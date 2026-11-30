-- GĐ8b (2026-11-30) — Khoá cứng chuyến điều xe đã duyệt + Duyệt sản lượng ngày. CHẠY TAY SAU 20261230, TRƯỚC deploy.
-- Người dùng chốt (phương án 2 tầng):
--  (a) Phiếu điều xe ĐÃ DUYỆT: CSDL chặn mọi thay đổi danh sách chuyến (`rows`) TRỪ các cột khối lượng / DRC (kl_*, drc_*)
--      để Sản lượng vẫn ghi ngược KL (writeBackToDispatch). Admin không bị chặn đổi chuyến (admin Huỷ duyệt là lối chính).
--  (b) "Duyệt sản lượng ngày" (quyền mới output.phe_duyet): chỉ duyệt được khi MỌI phiếu điều xe của ngày đó đã duyệt;
--      không duyệt ngày mình có nhập bản ghi (trừ admin). Đã duyệt ⇒ cấm thêm / sửa / xoá / import sản lượng ngày đó (mọi
--      người, kể cả admin — admin Huỷ duyệt có lý do) và KL trên phiếu điều xe ngày đó đứng yên.
-- Mọi CREATE OR REPLACE dispatch_entries_approval_guard / dispatch_unapprove về sau chép từ file này.

-- ───────────────────────── Helpers ─────────────────────────
create or replace function public.dispatch_rows_without_kl(p_rows jsonb)
returns jsonb language sql immutable as $$
  select case
    when p_rows is null or jsonb_typeof(p_rows) <> 'array' then p_rows
    else coalesce((
      select jsonb_agg(
        case when jsonb_typeof(e.val) = 'object' then
          coalesce((select jsonb_object_agg(k.key, k.value) from jsonb_each(e.val) k where k.key !~ '^(kl_|drc_)'), '{}'::jsonb)
        else e.val end
        order by e.ord)
      from jsonb_array_elements(p_rows) with ordinality as e(val, ord)
    ), '[]'::jsonb)
  end;
$$;

-- Ngày phiếu điều xe (text ISO hoặc dd/mm/yyyy) → DATE; sai định dạng ⇒ NULL.
create or replace function public.dispatch_entry_iso_date(p_ngay text)
returns date language plpgsql immutable as $$
begin
  if p_ngay is null then return null; end if;
  if p_ngay ~ '^\d{4}-\d{2}-\d{2}' then return substr(p_ngay, 1, 10)::date; end if;
  if p_ngay ~ '^\d{1,2}/\d{1,2}/\d{4}$' then return to_date(p_ngay, 'DD/MM/YYYY'); end if;
  return null;
exception when others then return null;
end $$;

-- ───────────────────────── Duyệt sản lượng ngày: bảng ─────────────────────────
create table if not exists public.output_day_approvals (
  id uuid primary key default gen_random_uuid(),
  factory_id uuid not null references public.factories(id) on delete cascade,
  ngay date not null,
  trang_thai text not null default 'da_duyet' check (trang_thai in ('da_duyet','da_huy')),
  nguoi_duyet_id uuid references auth.users(id),
  nguoi_duyet_ten text,
  duyet_luc timestamptz not null default now(),
  huy_boi uuid references auth.users(id),
  huy_luc timestamptz,
  ly_do_huy text
);
create unique index if not exists uq_output_day_approvals_active
  on public.output_day_approvals(factory_id, ngay) where trang_thai = 'da_duyet';
create index if not exists idx_output_day_approvals_factory_ngay on public.output_day_approvals(factory_id, ngay);
alter table public.output_day_approvals enable row level security;
drop policy if exists output_day_approvals_select on public.output_day_approvals;
create policy output_day_approvals_select on public.output_day_approvals
  for select to authenticated using (factory_id = public.current_profile_factory_id());

create table if not exists public.output_day_approval_logs (
  id uuid primary key default gen_random_uuid(),
  factory_id uuid not null references public.factories(id) on delete cascade,
  ngay date not null,
  hanh_dong text not null check (hanh_dong in ('duyet','huy_duyet')),
  ly_do text,
  nguoi_thuc_hien uuid references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists idx_output_day_approval_logs on public.output_day_approval_logs(factory_id, ngay, created_at);
alter table public.output_day_approval_logs enable row level security;
drop policy if exists output_day_approval_logs_select on public.output_day_approval_logs;
create policy output_day_approval_logs_select on public.output_day_approval_logs
  for select to authenticated using (factory_id = public.current_profile_factory_id());

create or replace function public.output_day_approval_logs_immutable()
returns trigger language plpgsql as $$
begin
  raise exception 'Nhật ký duyệt sản lượng không được sửa / xoá.';
end $$;
drop trigger if exists trg_output_day_approval_logs_immutable on public.output_day_approval_logs;
create trigger trg_output_day_approval_logs_immutable
  before update or delete on public.output_day_approval_logs
  for each row execute function public.output_day_approval_logs_immutable();

insert into public.permissions (code, module_name, action_name) values
  ('output.phe_duyet', 'output', 'phe_duyet')
on conflict (code) do nothing;
insert into public.role_permissions (role, permission_code) values ('admin', 'output.phe_duyet')
on conflict do nothing;

create or replace function public.output_day_locked(p_factory uuid, p_ngay date)
returns boolean language sql stable security definer set search_path = public as $$
  select p_ngay is not null and exists (
    select 1 from public.output_day_approvals a
    where a.factory_id = p_factory and a.ngay = p_ngay and a.trang_thai = 'da_duyet'
  );
$$;
grant execute on function public.output_day_locked(uuid, date) to authenticated;

-- ───────────────────────── Khoá production_records ─────────────────────────
create or replace function public.production_records_day_lock()
returns trigger language plpgsql as $$
declare
  v_rpc boolean := coalesce(current_setting('output.approval_rpc', true), '') = '1';
begin
  if v_rpc or auth.uid() is null then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op in ('UPDATE','DELETE') and public.output_day_locked(old.factory_id, old.ngay) then
    raise exception 'OUTPUT_DAY_LOCKED: Sản lượng ngày % đã duyệt — không sửa / xoá được (admin Huỷ duyệt trước).',
      to_char(old.ngay, 'DD/MM/YYYY');
  end if;
  if tg_op in ('INSERT','UPDATE') and public.output_day_locked(new.factory_id, new.ngay) then
    raise exception 'OUTPUT_DAY_LOCKED: Sản lượng ngày % đã duyệt — không thêm / sửa được (admin Huỷ duyệt trước).',
      to_char(new.ngay, 'DD/MM/YYYY');
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists trg_production_records_day_lock on public.production_records;
create trigger trg_production_records_day_lock
  before insert or update or delete on public.production_records
  for each row execute function public.production_records_day_lock();

-- ───────────────────────── Trigger khoá dispatch_entries (chép 20261230 + khoá chuyến) ─────────────────────────
create or replace function public.dispatch_entries_approval_guard()
returns trigger language plpgsql as $$
declare
  v_rpc boolean := coalesce(current_setting('dispatch.approval_rpc', true), '') = '1';
  v_admin boolean := coalesce(public.current_profile_is_admin(), false);
begin
  if v_rpc or auth.uid() is null then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'DELETE' then
    if old.trang_thai_duyet = 'da_duyet' and not v_admin then
      raise exception 'Phiếu điều xe đã duyệt — không xoá được (admin Huỷ duyệt trước).';
    end if;
    return old;
  end if;
  if tg_op = 'INSERT' then
    new.trang_thai_duyet := 'nhap';
    new.gui_duyet_luc := null; new.gui_duyet_boi := null;
    new.nguoi_duyet_id := null; new.nguoi_duyet_ten := null; new.duyet_luc := null; new.tra_ve_ly_do := null;
    return new;
  end if;
  if new.trang_thai_duyet is distinct from old.trang_thai_duyet
     or new.gui_duyet_luc is distinct from old.gui_duyet_luc
     or new.gui_duyet_boi is distinct from old.gui_duyet_boi
     or new.nguoi_duyet_id is distinct from old.nguoi_duyet_id
     or new.nguoi_duyet_ten is distinct from old.nguoi_duyet_ten
     or new.duyet_luc is distinct from old.duyet_luc
     or new.tra_ve_ly_do is distinct from old.tra_ve_ly_do then
    raise exception 'Trạng thái duyệt điều xe chỉ đổi qua nút Gửi duyệt / Duyệt / Trả về.';
  end if;
  if old.trang_thai_duyet = 'da_duyet' and not v_admin then
    if new.ngay is distinct from old.ngay
       or new.chung_nhan is distinct from old.chung_nhan
       or new.day_chuyen is distinct from old.day_chuyen then
      raise exception 'Phiếu điều xe đã duyệt — không sửa được.';
    end if;
    if public.dispatch_rows_without_kl(new.rows) is distinct from public.dispatch_rows_without_kl(old.rows) then
      raise exception 'Phiếu điều xe đã duyệt — không đổi được chuyến xe (admin Huỷ duyệt trước).';
    end if;
  end if;
  -- Khối lượng của ngày đã duyệt sản lượng đứng yên (kể cả admin — Huỷ duyệt sản lượng trước).
  if new.rows is distinct from old.rows
     and public.output_day_locked(old.factory_id, public.dispatch_entry_iso_date(old.ngay)) then
    raise exception 'Sản lượng ngày % đã duyệt — khối lượng phiếu điều xe không đổi được.', old.ngay;
  end if;
  return new;
end $$;

-- ───────────────────────── Huỷ duyệt điều xe (chép 20261230 + chặn khi SL ngày đã duyệt) ─────────────────────────
create or replace function public.dispatch_unapprove(p_entry_id uuid, p_ly_do text)
returns text language plpgsql security definer set search_path = public as $$
declare
  v public.dispatch_entries;
  v_uid uuid := auth.uid();
begin
  v := public.dispatch_lock_entry(p_entry_id);
  if not public.current_profile_is_admin() then raise exception 'Chỉ admin được huỷ duyệt.'; end if;
  if v.trang_thai_duyet <> 'da_duyet' then raise exception 'Phiếu chưa được duyệt.'; end if;
  if nullif(trim(coalesce(p_ly_do, '')), '') is null then raise exception 'Nhập lý do huỷ duyệt.'; end if;
  if public.output_day_locked(v.factory_id, public.dispatch_entry_iso_date(v.ngay)) then
    raise exception 'Sản lượng ngày % đã duyệt — Huỷ duyệt sản lượng ngày đó trước.', v.ngay;
  end if;
  perform set_config('dispatch.approval_rpc', '1', true);
  update public.dispatch_entries set
    trang_thai_duyet = 'nhap', nguoi_duyet_id = null, nguoi_duyet_ten = null, duyet_luc = null,
    gui_duyet_luc = null, gui_duyet_boi = null
    where id = p_entry_id;
  insert into public.dispatch_approval_logs (factory_id, entry_id, hanh_dong, ly_do, nguoi_thuc_hien)
    values (v.factory_id, p_entry_id, 'huy_duyet', trim(p_ly_do), v_uid);
  return 'nhap';
end $$;

-- ───────────────────────── RPC duyệt / huỷ duyệt sản lượng ngày ─────────────────────────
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

create or replace function public.output_unapprove_day(p_ngay date, p_ly_do text)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_fid uuid := public.current_profile_factory_id();
begin
  if v_uid is null or v_fid is null then raise exception 'Chưa đăng nhập.'; end if;
  if not public.current_profile_is_admin() then raise exception 'Chỉ admin được huỷ duyệt sản lượng.'; end if;
  if nullif(trim(coalesce(p_ly_do, '')), '') is null then raise exception 'Nhập lý do huỷ duyệt.'; end if;
  update public.output_day_approvals set trang_thai = 'da_huy', huy_boi = v_uid, huy_luc = now(), ly_do_huy = trim(p_ly_do)
    where factory_id = v_fid and ngay = p_ngay and trang_thai = 'da_duyet';
  if not found then raise exception 'Ngày này chưa được duyệt.'; end if;
  insert into public.output_day_approval_logs (factory_id, ngay, hanh_dong, ly_do, nguoi_thuc_hien)
    values (v_fid, p_ngay, 'huy_duyet', trim(p_ly_do), v_uid);
  return 'da_huy';
end $$;

revoke all on function public.output_approve_day(date) from public, anon;
revoke all on function public.output_unapprove_day(date, text) from public, anon;
grant execute on function public.output_approve_day(date) to authenticated;
grant execute on function public.output_unapprove_day(date, text) to authenticated;

-- Kiểm sau khi chạy:
-- select public.dispatch_rows_without_kl('[{"so_xe":"1A","kl_ct":"10","drc_c":"30"}]'::jsonb);  -- [{"so_xe":"1A"}]
-- select count(*) from public.output_day_approvals;
