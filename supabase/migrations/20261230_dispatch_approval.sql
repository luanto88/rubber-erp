-- GĐ8 kế hoạch khắc phục (2026-11-30) — Điều xe BỎ ký số, thay bằng luồng PHÊ DUYỆT. CHẠY TAY TRƯỚC deploy (sau 20261229).
-- Người dùng chốt: Nháp → Gửi duyệt → người có dispatch.phe_duyet Duyệt / Trả về (lý do) ngay trên dòng danh sách;
-- không tự duyệt phiếu mình lập (trừ admin); admin "Huỷ duyệt" (lý do). PDF dựng tại chỗ có dấu
-- "Phiếu được duyệt bởi {Tên} dd/mm/yyyy hh:mm:ss" (pdf-approval-stamp.ts) — không lưu bản cứng.
--
-- Cột trạng thái duyệt CHỈ ghi qua RPC (cờ phiên `dispatch.approval_rpc`), trigger chặn client sửa thẳng.
-- Phiếu ĐÃ DUYỆT: chặn đổi ngày / chứng nhận / dây chuyền và chặn xoá (trừ admin). Cột `rows` KHÔNG bị chặn
-- ở DB vì writeBackToDispatch (Sản lượng) phải ghi KL vào phiếu của người khác — sửa chuyến chặn ở giao diện.

-- Chạy trong SQL Editor: auth.uid() = NULL ⇒ trigger cho qua, phần chuyển dữ liệu cuối file không bị chặn.

alter table public.dispatch_entries
  add column if not exists trang_thai_duyet text not null default 'nhap',
  add column if not exists gui_duyet_luc timestamptz,
  add column if not exists gui_duyet_boi uuid references auth.users(id),
  add column if not exists nguoi_duyet_id uuid references auth.users(id),
  add column if not exists nguoi_duyet_ten text,
  add column if not exists duyet_luc timestamptz,
  add column if not exists tra_ve_ly_do text;

do $$ begin
  alter table public.dispatch_entries add constraint dispatch_entries_trang_thai_duyet_chk
    check (trang_thai_duyet in ('nhap','cho_duyet','da_duyet','tra_ve'));
exception when duplicate_object then null; end $$;

create index if not exists idx_dispatch_entries_factory_duyet on public.dispatch_entries(factory_id, trang_thai_duyet);

-- Nhật ký bất biến.
create table if not exists public.dispatch_approval_logs (
  id uuid primary key default gen_random_uuid(),
  factory_id uuid not null references public.factories(id) on delete cascade,
  entry_id uuid not null,
  hanh_dong text not null check (hanh_dong in ('gui_duyet','duyet','tra_ve','huy_duyet','ve_nhap','chuyen_tu_ky_so')),
  ly_do text,
  nguoi_thuc_hien uuid references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists idx_dispatch_approval_logs_entry on public.dispatch_approval_logs(entry_id, created_at);
alter table public.dispatch_approval_logs enable row level security;
drop policy if exists dispatch_approval_logs_select on public.dispatch_approval_logs;
create policy dispatch_approval_logs_select on public.dispatch_approval_logs
  for select to authenticated using (factory_id = public.current_profile_factory_id());

create or replace function public.dispatch_approval_logs_immutable()
returns trigger language plpgsql as $$
begin
  raise exception 'Nhật ký duyệt điều xe không được sửa / xoá.';
end $$;
drop trigger if exists trg_dispatch_approval_logs_immutable on public.dispatch_approval_logs;
create trigger trg_dispatch_approval_logs_immutable
  before update or delete on public.dispatch_approval_logs
  for each row execute function public.dispatch_approval_logs_immutable();

-- Trigger khoá trên dispatch_entries.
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
  if old.trang_thai_duyet = 'da_duyet' and not v_admin
     and (new.ngay is distinct from old.ngay
          or new.chung_nhan is distinct from old.chung_nhan
          or new.day_chuyen is distinct from old.day_chuyen) then
    raise exception 'Phiếu điều xe đã duyệt — không sửa được.';
  end if;
  return new;
end $$;

drop trigger if exists trg_dispatch_entries_approval_guard on public.dispatch_entries;
create trigger trg_dispatch_entries_approval_guard
  before insert or update or delete on public.dispatch_entries
  for each row execute function public.dispatch_entries_approval_guard();

-- Quyền người dùng bất kỳ (dùng cho chuông) — mirror fetchPermissionCodesForUser.
create or replace function public.dispatch_user_has_permission(p_uid uuid, p_code text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare v_role text;
begin
  select role into v_role from public.profiles where id = p_uid and status = 'active';
  if v_role is null then return false; end if;
  if v_role = 'admin' then return true; end if;
  if exists (select 1 from public.user_permissions where user_id = p_uid and granted = true) then
    return exists (select 1 from public.user_permissions where user_id = p_uid and granted = true and permission_code = p_code);
  end if;
  return exists (select 1 from public.role_permissions where role = v_role and permission_code = p_code);
end $$;
revoke all on function public.dispatch_user_has_permission(uuid, text) from public, anon, authenticated;

create or replace function public.dispatch_entry_label(p_entry public.dispatch_entries)
returns text language sql stable as $$
  select 'Bảng phân xe ngày ' || coalesce(
    case when p_entry.ngay ~ '^\d{4}-\d{2}-\d{2}' then to_char(p_entry.ngay::date, 'DD/MM/YYYY') else p_entry.ngay end, '')
    || coalesce(' · ' || p_entry.day_chuyen, '');
$$;

-- Lấy phiếu + khoá dòng + kiểm nhà máy.
create or replace function public.dispatch_lock_entry(p_entry_id uuid)
returns public.dispatch_entries language plpgsql security definer set search_path = public as $$
declare v public.dispatch_entries;
begin
  if auth.uid() is null then raise exception 'Chưa đăng nhập.'; end if;
  select * into v from public.dispatch_entries where id = p_entry_id for update;
  if not found or v.factory_id is distinct from public.current_profile_factory_id() then
    raise exception 'Không tìm thấy phiếu điều xe.';
  end if;
  return v;
end $$;
revoke all on function public.dispatch_lock_entry(uuid) from public, anon, authenticated;

-- 1. Gửi duyệt: người lập (có dispatch.edit) hoặc admin; từ Nháp / Trả về.
create or replace function public.dispatch_submit_approval(p_entry_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare
  v public.dispatch_entries;
  v_uid uuid := auth.uid();
  v_admin boolean := public.current_profile_is_admin();
begin
  v := public.dispatch_lock_entry(p_entry_id);
  if not (v_admin or (public.current_profile_has_permission('dispatch.edit') and v.created_by = v_uid)) then
    raise exception 'Chỉ người lập phiếu (hoặc admin) mới gửi duyệt được.';
  end if;
  if v.trang_thai_duyet not in ('nhap','tra_ve') then
    raise exception 'Phiếu đang chờ duyệt hoặc đã duyệt.';
  end if;
  if coalesce(jsonb_array_length(case when jsonb_typeof(v.rows) = 'array' then v.rows else '[]'::jsonb end), 0) = 0 then
    raise exception 'Phiếu chưa có chuyến xe nào.';
  end if;
  perform set_config('dispatch.approval_rpc', '1', true);
  update public.dispatch_entries set
    trang_thai_duyet = 'cho_duyet', gui_duyet_luc = now(), gui_duyet_boi = v_uid, tra_ve_ly_do = null
    where id = p_entry_id;
  insert into public.dispatch_approval_logs (factory_id, entry_id, hanh_dong, nguoi_thuc_hien)
    values (v.factory_id, p_entry_id, 'gui_duyet', v_uid);
  insert into public.notifications (factory_id, user_id, type, doc_id, doc_type, title, body, link)
  select v.factory_id, p.id, 'dieu_xe_cho_duyet', p_entry_id, 'dispatch_entry',
         'Phiếu điều xe chờ duyệt', public.dispatch_entry_label(v), '/dashboard/dispatch?entry=' || p_entry_id
  from public.profiles p
  where p.factory_id = v.factory_id and p.status = 'active' and p.id <> v_uid
    and public.dispatch_user_has_permission(p.id, 'dispatch.phe_duyet');
  return 'cho_duyet';
end $$;

-- 2. Duyệt / Trả về: dispatch.phe_duyet | admin; không tự duyệt phiếu mình lập (trừ admin).
create or replace function public.dispatch_review(p_entry_id uuid, p_action text, p_ly_do text default null)
returns text language plpgsql security definer set search_path = public as $$
declare
  v public.dispatch_entries;
  v_uid uuid := auth.uid();
  v_admin boolean := public.current_profile_is_admin();
  v_name text;
begin
  v := public.dispatch_lock_entry(p_entry_id);
  if not (v_admin or public.current_profile_has_permission('dispatch.phe_duyet')) then
    raise exception 'Bạn không có quyền duyệt phiếu điều xe.';
  end if;
  if not v_admin and v.created_by = v_uid then
    raise exception 'Không tự duyệt phiếu do chính mình lập.';
  end if;
  if v.trang_thai_duyet <> 'cho_duyet' then
    raise exception 'Phiếu không ở trạng thái chờ duyệt.';
  end if;
  perform set_config('dispatch.approval_rpc', '1', true);
  if p_action = 'approve' then
    select coalesce(nullif(trim(full_name), ''), username) into v_name from public.profiles where id = v_uid;
    update public.dispatch_entries set
      trang_thai_duyet = 'da_duyet', nguoi_duyet_id = v_uid, nguoi_duyet_ten = coalesce(v_name, 'Người duyệt'),
      duyet_luc = now(), tra_ve_ly_do = null
      where id = p_entry_id;
    insert into public.dispatch_approval_logs (factory_id, entry_id, hanh_dong, nguoi_thuc_hien)
      values (v.factory_id, p_entry_id, 'duyet', v_uid);
  elsif p_action = 'return' then
    if nullif(trim(coalesce(p_ly_do, '')), '') is null then raise exception 'Nhập lý do trả về.'; end if;
    update public.dispatch_entries set
      trang_thai_duyet = 'tra_ve', tra_ve_ly_do = trim(p_ly_do)
      where id = p_entry_id;
    insert into public.dispatch_approval_logs (factory_id, entry_id, hanh_dong, ly_do, nguoi_thuc_hien)
      values (v.factory_id, p_entry_id, 'tra_ve', trim(p_ly_do), v_uid);
  else
    raise exception 'Thao tác không hợp lệ.';
  end if;
  if v.created_by is not null and v.created_by <> v_uid then
    insert into public.notifications (factory_id, user_id, type, doc_id, doc_type, title, body, link)
    values (v.factory_id, v.created_by,
            case when p_action = 'approve' then 'dieu_xe_da_duyet' else 'dieu_xe_tra_ve' end,
            p_entry_id, 'dispatch_entry',
            case when p_action = 'approve' then 'Phiếu điều xe đã được duyệt' else 'Phiếu điều xe bị trả về' end,
            public.dispatch_entry_label(v) || case when p_action = 'return' then ' — ' || trim(p_ly_do) else '' end,
            '/dashboard/dispatch?entry=' || p_entry_id);
  end if;
  return case when p_action = 'approve' then 'da_duyet' else 'tra_ve' end;
end $$;

-- 3. Huỷ duyệt: CHỈ admin, lý do bắt buộc ⇒ về Nháp.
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
  perform set_config('dispatch.approval_rpc', '1', true);
  update public.dispatch_entries set
    trang_thai_duyet = 'nhap', nguoi_duyet_id = null, nguoi_duyet_ten = null, duyet_luc = null,
    gui_duyet_luc = null, gui_duyet_boi = null
    where id = p_entry_id;
  insert into public.dispatch_approval_logs (factory_id, entry_id, hanh_dong, ly_do, nguoi_thuc_hien)
    values (v.factory_id, p_entry_id, 'huy_duyet', trim(p_ly_do), v_uid);
  return 'nhap';
end $$;

-- 4. Sửa phiếu đang chờ duyệt ⇒ về Nháp (gọi sau khi Lưu): người lập | admin.
create or replace function public.dispatch_back_to_draft(p_entry_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare
  v public.dispatch_entries;
  v_uid uuid := auth.uid();
begin
  v := public.dispatch_lock_entry(p_entry_id);
  if not (public.current_profile_is_admin() or v.created_by = v_uid) then
    raise exception 'Chỉ người lập phiếu (hoặc admin) mới làm được.';
  end if;
  if v.trang_thai_duyet <> 'cho_duyet' then return v.trang_thai_duyet; end if;
  perform set_config('dispatch.approval_rpc', '1', true);
  update public.dispatch_entries set trang_thai_duyet = 'nhap', gui_duyet_luc = null, gui_duyet_boi = null
    where id = p_entry_id;
  insert into public.dispatch_approval_logs (factory_id, entry_id, hanh_dong, ly_do, nguoi_thuc_hien)
    values (v.factory_id, p_entry_id, 've_nhap', 'Sửa phiếu khi đang chờ duyệt', v_uid);
  return 'nhap';
end $$;

revoke all on function public.dispatch_submit_approval(uuid) from public, anon;
revoke all on function public.dispatch_review(uuid, text, text) from public, anon;
revoke all on function public.dispatch_unapprove(uuid, text) from public, anon;
revoke all on function public.dispatch_back_to_draft(uuid) from public, anon;
grant execute on function public.dispatch_submit_approval(uuid) to authenticated;
grant execute on function public.dispatch_review(uuid, text, text) to authenticated;
grant execute on function public.dispatch_unapprove(uuid, text) to authenticated;
grant execute on function public.dispatch_back_to_draft(uuid) to authenticated;

-- Chuyển dữ liệu từ ký số cũ (yêu cầu ký mới nhất của mỗi phiếu, bỏ yêu cầu đã huỷ).
with latest as (
  select distinct on (y.ban_ghi_id) y.ban_ghi_id, y.id, y.trang_thai, y.hoan_tat_luc, y.tao_luc, y.nguoi_tao
  from public.yeu_cau_ky y
  where y.modun = 'dispatch' and y.ban_ghi_id is not null and y.trang_thai in ('dang_luan_chuyen','hoan_tat')
  order by y.ban_ghi_id, y.tao_luc desc
), approver as (
  select distinct on (nk.yeu_cau_id) nk.yeu_cau_id, nk.user_id, nk.ky_luc
  from public.nguoi_ky nk
  where nk.vai_tro = 'phe_duyet'
  order by nk.yeu_cau_id, nk.thu_tu desc
)
update public.dispatch_entries e set
  trang_thai_duyet = case when l.trang_thai = 'hoan_tat' then 'da_duyet' else 'cho_duyet' end,
  gui_duyet_luc = l.tao_luc,
  gui_duyet_boi = l.nguoi_tao,
  nguoi_duyet_id = case when l.trang_thai = 'hoan_tat' then a.user_id end,
  nguoi_duyet_ten = case when l.trang_thai = 'hoan_tat'
    then coalesce((select coalesce(nullif(trim(p.full_name), ''), p.username) from public.profiles p where p.id = a.user_id), 'Người duyệt') end,
  duyet_luc = case when l.trang_thai = 'hoan_tat' then coalesce(a.ky_luc, l.hoan_tat_luc) end
from latest l
left join approver a on a.yeu_cau_id = l.id
where e.id = l.ban_ghi_id and e.trang_thai_duyet = 'nhap';

insert into public.dispatch_approval_logs (factory_id, entry_id, hanh_dong, ly_do)
select e.factory_id, e.id, 'chuyen_tu_ky_so', 'Chuyển từ ký số: ' || e.trang_thai_duyet
from public.dispatch_entries e
where e.trang_thai_duyet <> 'nhap'
  and not exists (select 1 from public.dispatch_approval_logs g where g.entry_id = e.id);

-- Kiểm sau khi chạy:
-- select trang_thai_duyet, count(*) from public.dispatch_entries group by 1;
