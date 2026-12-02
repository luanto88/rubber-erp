-- Chấm công — GĐ1 khắc phục đợt 2 (cung_cap_dl/sua_bug_2.md Phần 3, 2026-12-02). CHẠY TAY trên Supabase SQL Editor
-- SAU 20261234, TRƯỚC khi deploy code. An toàn chạy lại.
--
-- Người dùng chốt:
--   * "Để sau" (attendance_discard_section): chỉ xoá bản nháp — KHÔNG khoá, quay lại điểm danh bình thường.
--     Người không phải admin: chỉ phiếu đang lập / bị trả về, không có dòng đã gửi; phiếu Tổ có phân công người khác
--     giao ⇒ chỉ xoá phần của chính mình. Admin bỏ được phiếu đã gửi / đã duyệt (lý do bắt buộc).
--     Trước đây người lập / mark / mark_all xoá được cả phiếu đã gửi và lý do bị vứt bỏ (không lưu ở đâu).
--   * "Báo nghỉ" (attendance_mark_section_off): trạng thái mới 'nghi' — lý do bắt buộc, KHÔNG xoá phiếu, khoá điểm danh /
--     gửi; Ca sản xuất đã có kiện thành phẩm quét ngày + ca + dây chuyền ⇒ chặn. Văn phòng CHỈ "Duyệt xác nhận nghỉ"
--     (attendance_review_sections hành động 'duyet' nhận phần 'nghi'; 'tra_ve' bị từ chối). Mở lại CHỈ admin
--     (attendance_reopen_off_section, lý do bắt buộc).
--   * Mọi thao tác Để sau / Báo nghỉ / Duyệt nghỉ / Mở lại ghi nhật ký cấp phiếu attendance_section_logs (bất biến).
--   * Phiếu 'tra_ve' không còn dòng = phiếu trống (như 'dang_lam' trống) ⇒ không chặn đủ duyệt.
--   * Thêm / xoá dòng làm phiếu đổi giữa trống ↔ có người ⇒ tự tính lại trạng thái phiếu ngày (trigger dòng).
--   * attendance_sheet_sections.qr_point_id / qr_point_set_by: điểm QR điểm danh người dùng chọn (nhớ khi đổi máy).
--
-- Về sau mọi CREATE OR REPLACE attendance_recompute_sheet / attendance_discard_section / attendance_review_sections /
-- attendance_lock_section_for_edit PHẢI chép từ file này (save / submit / open giữ ở file cũ: 20261223 / 20261229 / 20261222).

-- ── 1. Cột + ràng buộc ───────────────────────────────────────────────────────
alter table public.attendance_sheet_sections drop constraint if exists attendance_sheet_sections_trang_thai_check;
alter table public.attendance_sheet_sections add constraint attendance_sheet_sections_trang_thai_check
  check (trang_thai in ('dang_lam', 'da_gui', 'da_duyet', 'tra_ve', 'nghi'));
alter table public.attendance_sheet_sections add column if not exists nghi_ly_do text;
alter table public.attendance_sheet_sections add column if not exists nghi_boi uuid references auth.users(id);
alter table public.attendance_sheet_sections add column if not exists nghi_luc timestamptz;
alter table public.attendance_sheet_sections add column if not exists qr_point_id uuid
  references public.attendance_qr_points(id) on delete set null;
alter table public.attendance_sheet_sections add column if not exists qr_point_set_by uuid references auth.users(id);
create index if not exists idx_attendance_sheet_sections_qr_by
  on public.attendance_sheet_sections (qr_point_set_by, updated_at desc) where qr_point_id is not null;

-- ── 2. Nhật ký cấp phiếu Ca/Tổ (attendance_logs bắt buộc theo từng người nên không dùng được) ──
create table if not exists public.attendance_section_logs (
  id uuid primary key default gen_random_uuid(),
  factory_id uuid not null references public.factories(id),
  sheet_id uuid,               -- không khoá ngoại: phiếu có thể bị xoá, nhật ký giữ lại
  section_id uuid,
  ngay date not null,
  ma_phieu text,
  ca text,
  hanh_dong text not null check (hanh_dong in ('bo_phieu_ca', 'bo_phan_cua_toi', 'bao_nghi_ca', 'duyet_nghi', 'mo_lai_ca_nghi')),
  trang_thai_truoc text,
  ly_do text,
  nguoi_thuc_hien_id uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists idx_attendance_section_logs on public.attendance_section_logs (factory_id, ngay);
alter table public.attendance_section_logs enable row level security;
drop policy if exists attendance_section_logs_select on public.attendance_section_logs;
create policy attendance_section_logs_select on public.attendance_section_logs for select to authenticated
  using (factory_id = public.current_profile_factory_id());

create or replace function public.attendance_section_logs_immutable()
returns trigger language plpgsql as $$
begin
  raise exception 'Nhật ký phiếu điểm danh không được sửa hoặc xoá.';
end $$;
drop trigger if exists trg_attendance_section_logs_immutable on public.attendance_section_logs;
create trigger trg_attendance_section_logs_immutable before update or delete on public.attendance_section_logs
  for each row execute function public.attendance_section_logs_immutable();

-- ── 3. Trạng thái phiếu ngày (chép 20261212): bỏ phiếu trống (đang lập / trả về, 0 dòng); 'nghi' chưa duyệt = chờ ──
create or replace function public.attendance_recompute_sheet(p_sheet_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_total int; v_duyet int; v_tra int; v_gui int; v_status text;
begin
  select count(*),
         count(*) filter (where sec.trang_thai = 'da_duyet' or (sec.trang_thai = 'nghi' and sec.duyet_luc is not null)),
         count(*) filter (where sec.trang_thai = 'tra_ve'),
         count(*) filter (where sec.trang_thai in ('da_gui', 'da_duyet', 'nghi'))
    into v_total, v_duyet, v_tra, v_gui
    from public.attendance_sheet_sections sec
    where sec.sheet_id = p_sheet_id
      and not (sec.trang_thai in ('dang_lam', 'tra_ve')
               and not exists (select 1 from public.attendance_sheet_lines l where l.section_id = sec.id));
  v_status := case
    when v_total = 0 then 'dang_lap'
    when v_duyet = v_total then 'da_duyet'
    when v_tra > 0 then 'tra_ve'
    when v_gui = v_total then 'da_gui'
    else 'dang_lap' end;
  update public.attendance_daily_sheets set trang_thai = v_status where id = p_sheet_id and trang_thai is distinct from v_status;
  return v_status;
end $$;
revoke all on function public.attendance_recompute_sheet(uuid) from public, anon, authenticated;

-- Thêm / xoá dòng làm phiếu đổi trống ↔ có người ⇒ tính lại phiếu ngày (attendance_save_section chỉ tính lại ở vài nhánh).
create or replace function public.attendance_sheet_lines_recompute()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_sec uuid := coalesce(new.section_id, old.section_id);
  v_sheet uuid;
  v_status text;
  v_n int;
begin
  select sec.sheet_id, sec.trang_thai into v_sheet, v_status from public.attendance_sheet_sections sec where sec.id = v_sec;
  if v_sheet is null or v_status not in ('dang_lam', 'tra_ve') then return null; end if;
  select count(*) into v_n from public.attendance_sheet_lines where section_id = v_sec;
  if (tg_op = 'INSERT' and v_n = 1) or (tg_op = 'DELETE' and v_n = 0) then
    perform public.attendance_recompute_sheet(v_sheet);
  end if;
  return null;
end $$;
drop trigger if exists trg_attendance_sheet_lines_recompute on public.attendance_sheet_lines;
create trigger trg_attendance_sheet_lines_recompute after insert or delete on public.attendance_sheet_lines
  for each row execute function public.attendance_sheet_lines_recompute();

-- ── 4. Tính lại ngày công truc_ca của danh sách người sau khi bỏ / báo nghỉ phiếu ĐÃ DUYỆT (tách từ 20261212) ──
create or replace function public.attendance_recompute_staff_days_internal(
  p_fid uuid, p_ngay date, p_staff uuid[], p_note text, p_uid uuid
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_sid uuid;
  v_old record;
  v_new_status text;
  v_new_xep text;
  v_new_ly_do text;
  v_line_id uuid;
  v_updated int := 0;
  v_deleted int := 0;
begin
  foreach v_sid in array coalesce(p_staff, '{}') loop
    v_new_status := null; v_new_xep := null; v_new_ly_do := null; v_line_id := null;
    with src as (
      select l.id, l.diem_danh, l.xep_loai, l.vang_loai, l.ly_do, l.updated_at
      from public.attendance_sheet_lines l
      join public.attendance_sheet_sections sec on sec.id = l.section_id
      join public.attendance_daily_sheets s on s.id = sec.sheet_id
      where l.staff_id = v_sid and s.ngay = p_ngay and s.factory_id = p_fid and sec.trang_thai = 'da_duyet'
      union all
      select l.id, 'co', 'A', null, null, l.updated_at
      from public.attendance_sheet_lines l
      join public.attendance_sheet_sections sec on sec.id = l.section_id
      join public.attendance_daily_sheets s on s.id = sec.sheet_id
      where l.thay_the_staff_id = v_sid and l.diem_danh = 'vang'
        and s.ngay = p_ngay and s.factory_id = p_fid and sec.trang_thai = 'da_duyet'
    )
    select
      case when bool_or(src.diem_danh = 'co') then 'co_mat'
           when bool_or(src.vang_loai = 'khong_phep') then 'nghi_khong_phep'
           else 'nghi_co_phep' end,
      case when bool_or(src.diem_danh = 'co') then case when bool_or(src.xep_loai = 'B') then 'B' else 'A' end end,
      (array_agg(src.ly_do order by src.updated_at desc) filter (where src.vang_loai = 'khong_phep'))[1],
      (array_agg(src.id order by (src.diem_danh = 'co') desc, src.updated_at desc))[1]
      into v_new_status, v_new_xep, v_new_ly_do, v_line_id
    from src
    having count(*) > 0;

    select id, trang_thai, xep_loai, nguon into v_old
      from public.attendance_records
      where factory_id = p_fid and staff_id = v_sid and ngay = p_ngay
      for update;
    if not found or v_old.nguon <> 'truc_ca' then continue; end if;

    if v_new_status is null then
      delete from public.attendance_records where id = v_old.id;
      insert into public.attendance_logs (factory_id, staff_id, ngay, hanh_dong, trang_thai_truoc, trang_thai_sau,
        xep_loai_truoc, xep_loai_sau, nguon_truoc, nguon_sau, ly_do, nguoi_thuc_hien_id)
      values (p_fid, v_sid, p_ngay, 'xoa_phieu', v_old.trang_thai, null, v_old.xep_loai, null, v_old.nguon, null, p_note, p_uid);
      v_deleted := v_deleted + 1;
    else
      if v_new_status <> 'co_mat' then v_new_xep := null; end if;
      if v_new_status <> 'nghi_khong_phep' then v_new_ly_do := null; end if;
      update public.attendance_records
        set trang_thai = v_new_status, xep_loai = v_new_xep, ly_do = v_new_ly_do, dung_phep_thuong = false,
            updated_by = p_uid, sheet_line_id = v_line_id
        where id = v_old.id;
      insert into public.attendance_logs (factory_id, staff_id, ngay, hanh_dong, trang_thai_truoc, trang_thai_sau,
        xep_loai_truoc, xep_loai_sau, nguon_truoc, nguon_sau, ly_do, nguoi_thuc_hien_id)
      values (p_fid, v_sid, p_ngay, 'xoa_phieu', v_old.trang_thai, v_new_status, v_old.xep_loai, v_new_xep,
              v_old.nguon, 'truc_ca', p_note, p_uid);
      v_updated := v_updated + 1;
    end if;
  end loop;
  return jsonb_build_object('records_updated', v_updated, 'records_deleted', v_deleted);
end $$;
revoke all on function public.attendance_recompute_staff_days_internal(uuid, date, uuid[], text, uuid) from public, anon, authenticated;

-- ── 5. Khoá sửa: phiếu đã báo nghỉ (chép 20261222 + chặn 'nghi'; save / submit gọi hàm này) ──
create or replace function public.attendance_lock_section_for_edit(p_section_id uuid)
returns table (section_id uuid, sheet_id uuid, factory_id uuid, ngay date, trang_thai text)
language plpgsql security definer set search_path = public as $$
declare
  v record;
  v_ok boolean;
begin
  select sec.id, sec.sheet_id, sec.factory_id, sec.trang_thai, sec.truc_ca_user_id, sec.ca, s.ngay,
         coalesce(u.loai, 'ca') as unit_loai, coalesce(u.phan_ca, false) as phan_ca
    into v
    from public.attendance_sheet_sections sec
    join public.attendance_daily_sheets s on s.id = sec.sheet_id
    left join public.attendance_units u on u.factory_id = sec.factory_id and u.code = sec.ca
    where sec.id = p_section_id
    for update of sec;
  if not found or v.factory_id is distinct from public.current_profile_factory_id() then raise exception 'Không tìm thấy phần điểm danh.'; end if;
  if v.trang_thai = 'nghi' then
    raise exception 'Ca/Tổ này đã được báo nghỉ — không thể điểm danh hoặc gửi. Cần thay đổi: báo quản trị viên (Admin) mở lại.';
  end if;

  if v.unit_loai = 'to' then
    v_ok := public.attendance_can_edit_any_section()
         or (public.attendance_can_shift() and (
              v.truc_ca_user_id = auth.uid()
              or public.attendance_assigned_to(v.factory_id, v.ca)
              or (v.phan_ca and cardinality(public.attendance_my_ca_codes(v.factory_id)) > 0)));
    if not v_ok then raise exception 'Bạn chưa được phân công điểm danh tổ này — chỉ xem được.'; end if;
    if v.trang_thai = 'da_duyet' then raise exception 'Phiếu đã được duyệt — không sửa được nữa.'; end if;
  else
    if not (public.attendance_can_edit_any_section() or (v.truc_ca_user_id = auth.uid() and public.attendance_can_shift())) then
      raise exception 'Phần này do trực ca khác lập — bạn chỉ xem được.';
    end if;
    if v.trang_thai = 'da_gui' then raise exception 'Phần đã gửi chấm công, đang chờ văn phòng duyệt — không sửa được.'; end if;
    if v.trang_thai = 'da_duyet' then raise exception 'Phần đã được duyệt — không sửa được nữa.'; end if;
  end if;
  return query select v.id, v.sheet_id, v.factory_id, v.ngay, v.trang_thai;
end $$;

-- ── 6. "Để sau" (chép 20261212, siết quyền + ghi nhật ký + phiếu Tổ nhiều người giao) ──
create or replace function public.attendance_discard_section(p_section_id uuid, p_ly_do text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_fid uuid := public.current_profile_factory_id();
  v_is_admin boolean := public.current_profile_is_admin();
  v_ly_do text := nullif(btrim(coalesce(p_ly_do, '')), '');
  v_sec record;
  v_label text;
  v_staff uuid[] := '{}';
  v_res jsonb := '{}'::jsonb;
  v_left int;
begin
  if v_uid is null then raise exception 'Chưa đăng nhập.'; end if;
  select sec.id, sec.sheet_id, sec.factory_id, sec.ca, sec.trang_thai, sec.truc_ca_user_id, s.ngay, s.ma_phieu,
         coalesce(u.loai, 'ca') as unit_loai, coalesce(u.ten, 'Ca/Tổ ' || sec.ca) as ten
    into v_sec
    from public.attendance_sheet_sections sec
    join public.attendance_daily_sheets s on s.id = sec.sheet_id
    left join public.attendance_units u on u.factory_id = sec.factory_id and u.code = sec.ca
    where sec.id = p_section_id
    for update of sec;
  if not found or v_sec.factory_id is distinct from v_fid then raise exception 'Không tìm thấy phiếu ca.'; end if;
  v_label := v_sec.ten;
  if public.attendance_month_locked(v_fid, v_sec.ngay) then
    raise exception '%', public.attendance_month_lock_message(v_sec.ngay);
  end if;
  if v_sec.trang_thai = 'nghi' then
    raise exception '% đã được báo nghỉ — muốn thay đổi, nhờ quản trị viên (Admin) mở lại.', v_label;
  end if;

  if v_sec.trang_thai in ('da_gui', 'da_duyet') then
    if not v_is_admin then
      raise exception '% đã gửi chấm công — chỉ quản trị viên được bỏ (hoặc nhờ văn phòng trả về).', v_label;
    end if;
    if v_ly_do is null then raise exception 'Bỏ phiếu đã gửi / đã duyệt phải nhập lý do.'; end if;
  elsif not v_is_admin then
    if not (public.attendance_can_edit_any_section()
            or (public.attendance_can_shift() and (v_sec.truc_ca_user_id = v_uid
                                                  or public.attendance_assigned_to(v_fid, v_sec.ca)))) then
      raise exception 'Bạn không có quyền bỏ phiếu này.';
    end if;
    if exists (select 1 from public.attendance_sheet_lines l where l.section_id = p_section_id and l.gui_luc is not null) then
      raise exception '% có phân công đã gửi — không bỏ được. Nhờ quản trị viên thu hồi.', v_label;
    end if;
    -- Phiếu Tổ có phân công người khác giao ⇒ chỉ xoá phần của chính mình.
    if v_sec.unit_loai = 'to' and exists (
         select 1 from public.attendance_sheet_lines l
         where l.section_id = p_section_id and l.lap_boi is not null and l.lap_boi <> v_uid) then
      delete from public.attendance_sheet_lines l where l.section_id = p_section_id and l.lap_boi = v_uid;
      select count(*) into v_left from public.attendance_sheet_lines where section_id = p_section_id;
      insert into public.attendance_section_logs (factory_id, sheet_id, section_id, ngay, ma_phieu, ca, hanh_dong,
        trang_thai_truoc, ly_do, nguoi_thuc_hien_id)
      values (v_fid, v_sec.sheet_id, p_section_id, v_sec.ngay, v_sec.ma_phieu, v_sec.ca, 'bo_phan_cua_toi',
              v_sec.trang_thai, v_ly_do, v_uid);
      perform public.attendance_recompute_sheet(v_sec.sheet_id);
      return jsonb_build_object('mode', 'own_lines', 'left', v_left);
    end if;
  end if;

  if v_sec.trang_thai = 'da_duyet' then
    select coalesce(array_agg(distinct x), '{}') into v_staff from (
      select l.staff_id as x from public.attendance_sheet_lines l where l.section_id = p_section_id
      union
      select l.thay_the_staff_id from public.attendance_sheet_lines l
        where l.section_id = p_section_id and l.diem_danh = 'vang' and l.thay_the_staff_id is not null
    ) t where x is not null;
  end if;

  insert into public.attendance_section_logs (factory_id, sheet_id, section_id, ngay, ma_phieu, ca, hanh_dong,
    trang_thai_truoc, ly_do, nguoi_thuc_hien_id)
  values (v_fid, v_sec.sheet_id, p_section_id, v_sec.ngay, v_sec.ma_phieu, v_sec.ca, 'bo_phieu_ca',
          v_sec.trang_thai, v_ly_do, v_uid);
  delete from public.attendance_sheet_sections where id = p_section_id;
  if cardinality(v_staff) > 0 then
    v_res := public.attendance_recompute_staff_days_internal(v_fid, v_sec.ngay, v_staff,
      'Bỏ phiếu ' || v_label || ' — ' || v_sec.ma_phieu || coalesce(' — ' || v_ly_do, ''), v_uid);
  end if;
  perform public.attendance_recompute_sheet(v_sec.sheet_id);
  return v_res || jsonb_build_object('mode', 'section');
end $$;
revoke all on function public.attendance_discard_section(uuid, text) from public, anon;
grant execute on function public.attendance_discard_section(uuid, text) to authenticated;

-- ── 7. "Báo nghỉ" ────────────────────────────────────────────────────────────
create or replace function public.attendance_mark_section_off(p_section_id uuid, p_ly_do text)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_fid uuid := public.current_profile_factory_id();
  v_is_admin boolean := public.current_profile_is_admin();
  v_ly_do text := nullif(btrim(coalesce(p_ly_do, '')), '');
  v_sec record;
  v_staff uuid[] := '{}';
begin
  if v_uid is null then raise exception 'Chưa đăng nhập.'; end if;
  if v_ly_do is null then raise exception 'Báo nghỉ phải nhập lý do.'; end if;
  select sec.id, sec.sheet_id, sec.factory_id, sec.ca, sec.trang_thai, sec.truc_ca_user_id, s.ngay, s.ma_phieu, s.day_chuyen,
         coalesce(u.loai, 'ca') as unit_loai, coalesce(u.ten, 'Ca/Tổ ' || sec.ca) as ten
    into v_sec
    from public.attendance_sheet_sections sec
    join public.attendance_daily_sheets s on s.id = sec.sheet_id
    left join public.attendance_units u on u.factory_id = sec.factory_id and u.code = sec.ca
    where sec.id = p_section_id
    for update of sec;
  if not found or v_sec.factory_id is distinct from v_fid then raise exception 'Không tìm thấy phiếu ca.'; end if;
  if public.attendance_month_locked(v_fid, v_sec.ngay) then
    raise exception '%', public.attendance_month_lock_message(v_sec.ngay);
  end if;
  if v_sec.trang_thai = 'nghi' then raise exception '% đã được báo nghỉ.', v_sec.ten; end if;

  if v_sec.trang_thai in ('da_gui', 'da_duyet') then
    if not v_is_admin then
      raise exception '% đã gửi chấm công — chỉ quản trị viên được báo nghỉ (hoặc nhờ văn phòng trả về).', v_sec.ten;
    end if;
  elsif not v_is_admin then
    if not (public.attendance_can_edit_any_section()
            or (public.attendance_can_shift() and (v_sec.truc_ca_user_id = v_uid
                                                  or public.attendance_assigned_to(v_fid, v_sec.ca)))) then
      raise exception 'Bạn không có quyền báo nghỉ %.', v_sec.ten;
    end if;
    if exists (select 1 from public.attendance_sheet_lines l where l.section_id = p_section_id and l.gui_luc is not null) then
      raise exception '% có phân công đã gửi — không báo nghỉ được. Nhờ quản trị viên thu hồi.', v_sec.ten;
    end if;
  end if;

  -- Ca sản xuất đã có kiện thành phẩm quét ⇒ ca có làm, không báo nghỉ.
  if v_sec.unit_loai = 'ca' and exists (
       select 1 from public.lot_transactions lt join public.lots l on l.id = lt.lot_id
       where l.factory_id = v_fid and lt.ngay_nhap = v_sec.ngay and lt.ca = v_sec.ca
         and (l.day_chuyen is null or l.day_chuyen = v_sec.day_chuyen)) then
    raise exception '% ngày % đã có kiện thành phẩm — không báo nghỉ được.', v_sec.ten, to_char(v_sec.ngay, 'DD/MM/YYYY');
  end if;

  if v_sec.trang_thai = 'da_duyet' then
    select coalesce(array_agg(distinct x), '{}') into v_staff from (
      select l.staff_id as x from public.attendance_sheet_lines l where l.section_id = p_section_id
      union
      select l.thay_the_staff_id from public.attendance_sheet_lines l
        where l.section_id = p_section_id and l.diem_danh = 'vang' and l.thay_the_staff_id is not null
    ) t where x is not null;
  end if;

  delete from public.attendance_sheet_lines where section_id = p_section_id;
  update public.attendance_sheet_sections
    set trang_thai = 'nghi', nghi_ly_do = v_ly_do, nghi_boi = v_uid, nghi_luc = now(),
        duyet_luc = null, duyet_boi = null, gui_luc = null, gui_boi = null,
        tra_ve_ly_do = null, tra_ve_luc = null, tra_ve_boi = null
    where id = p_section_id;
  if cardinality(v_staff) > 0 then
    perform public.attendance_recompute_staff_days_internal(v_fid, v_sec.ngay, v_staff,
      'Báo nghỉ ' || v_sec.ten || ' — ' || v_sec.ma_phieu || ' — ' || v_ly_do, v_uid);
  end if;
  insert into public.attendance_section_logs (factory_id, sheet_id, section_id, ngay, ma_phieu, ca, hanh_dong,
    trang_thai_truoc, ly_do, nguoi_thuc_hien_id)
  values (v_fid, v_sec.sheet_id, p_section_id, v_sec.ngay, v_sec.ma_phieu, v_sec.ca, 'bao_nghi_ca',
          v_sec.trang_thai, v_ly_do, v_uid);
  perform public.attendance_recompute_sheet(v_sec.sheet_id);

  insert into public.notifications (factory_id, user_id, type, doc_id, doc_type, title, body, link)
  select v_fid, p.id, 'diem_danh_cho_duyet', v_sec.sheet_id, 'attendance_sheet',
         'Báo nghỉ chờ duyệt xác nhận',
         v_sec.ma_phieu || ' · ' || v_sec.ten || ' — ' || v_ly_do,
         '/dashboard/attendance/sheet/' || v_sec.sheet_id
  from public.profiles p
  where p.factory_id = v_fid and p.status = 'active' and p.id <> v_uid
    and public.attendance_user_has_permission(p.id, 'attendance.approve');
  return 'nghi';
end $$;
revoke all on function public.attendance_mark_section_off(uuid, text) from public, anon;
grant execute on function public.attendance_mark_section_off(uuid, text) to authenticated;

-- ── 8. Mở lại ca đã báo nghỉ — CHỈ admin ────────────────────────────────────
create or replace function public.attendance_reopen_off_section(p_section_id uuid, p_ly_do text)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_fid uuid := public.current_profile_factory_id();
  v_ly_do text := nullif(btrim(coalesce(p_ly_do, '')), '');
  v_sec record;
begin
  if v_uid is null then raise exception 'Chưa đăng nhập.'; end if;
  if not public.current_profile_is_admin() then raise exception 'Chỉ quản trị viên được mở lại ca đã báo nghỉ.'; end if;
  if v_ly_do is null then raise exception 'Mở lại phải nhập lý do.'; end if;
  select sec.id, sec.sheet_id, sec.factory_id, sec.ca, sec.trang_thai, s.ngay, s.ma_phieu
    into v_sec
    from public.attendance_sheet_sections sec join public.attendance_daily_sheets s on s.id = sec.sheet_id
    where sec.id = p_section_id for update of sec;
  if not found or v_sec.factory_id is distinct from v_fid then raise exception 'Không tìm thấy phiếu ca.'; end if;
  if v_sec.trang_thai <> 'nghi' then raise exception 'Phiếu này không ở trạng thái báo nghỉ.'; end if;
  if public.attendance_month_locked(v_fid, v_sec.ngay) then
    raise exception '%', public.attendance_month_lock_message(v_sec.ngay);
  end if;
  update public.attendance_sheet_sections
    set trang_thai = 'dang_lam', nghi_ly_do = null, nghi_boi = null, nghi_luc = null, duyet_luc = null, duyet_boi = null
    where id = p_section_id;
  insert into public.attendance_section_logs (factory_id, sheet_id, section_id, ngay, ma_phieu, ca, hanh_dong,
    trang_thai_truoc, ly_do, nguoi_thuc_hien_id)
  values (v_fid, v_sec.sheet_id, p_section_id, v_sec.ngay, v_sec.ma_phieu, v_sec.ca, 'mo_lai_ca_nghi', 'nghi', v_ly_do, v_uid);
  perform public.attendance_recompute_sheet(v_sec.sheet_id);
  return 'dang_lam';
end $$;
revoke all on function public.attendance_reopen_off_section(uuid, text) from public, anon;
grant execute on function public.attendance_reopen_off_section(uuid, text) to authenticated;

-- ── 9. Duyệt / trả về (chép 20261206; thêm duyệt xác nhận phần 'nghi', không trả về phần 'nghi') ──
create or replace function public.attendance_review_sections(p_section_ids uuid[], p_hanh_dong text, p_ly_do text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_fid uuid := public.current_profile_factory_id();
  v_ly_do text := nullif(btrim(coalesce(p_ly_do, '')), '');
  v_sec record;
  v_pair record;
  v_old record;
  v_new_status text;
  v_new_xep text;
  v_new_ly_do text;
  v_line_id uuid;
  v_sections int := 0;
  v_records int := 0;
  v_skipped int := 0;
  v_sheet_ids uuid[] := '{}';
  v_pairs_staff uuid[] := '{}';
  v_pairs_ngay date[] := '{}';
  v_label text;
  i int;
begin
  if v_uid is null then raise exception 'Chưa đăng nhập.'; end if;
  if not public.attendance_can_review() then raise exception 'Bạn không có quyền duyệt phiếu điểm danh.'; end if;
  if p_hanh_dong not in ('duyet', 'tra_ve') then raise exception 'Thao tác không hợp lệ.'; end if;
  if p_hanh_dong = 'tra_ve' and v_ly_do is null then raise exception 'Trả về phải nhập lý do.'; end if;
  if coalesce(array_length(p_section_ids, 1), 0) = 0 then return jsonb_build_object('sections', 0); end if;

  for v_sec in
    select sec.id, sec.sheet_id, sec.factory_id, sec.loai, sec.ca, sec.trang_thai, sec.duyet_luc, sec.truc_ca_user_id,
           s.ngay, s.ma_phieu, s.day_chuyen
    from public.attendance_sheet_sections sec join public.attendance_daily_sheets s on s.id = sec.sheet_id
    where sec.id = any(p_section_ids)
    for update of sec
  loop
    if v_sec.factory_id is distinct from v_fid then raise exception 'Sai nhà máy.'; end if;
    v_label := v_sec.ma_phieu || ' · ' || public.attendance_section_label(v_sec.loai, v_sec.ca);
    if v_sec.trang_thai = 'nghi' then
      if p_hanh_dong = 'tra_ve' then
        raise exception '% đã báo nghỉ — chỉ duyệt xác nhận; muốn đổi nhờ quản trị viên mở lại.', v_label;
      end if;
      if v_sec.duyet_luc is not null then raise exception '% đã được duyệt xác nhận nghỉ.', v_label; end if;
      update public.attendance_sheet_sections set duyet_luc = now(), duyet_boi = v_uid where id = v_sec.id;
      insert into public.attendance_section_logs (factory_id, sheet_id, section_id, ngay, ma_phieu, ca, hanh_dong,
        trang_thai_truoc, ly_do, nguoi_thuc_hien_id)
      values (v_fid, v_sec.sheet_id, v_sec.id, v_sec.ngay, v_sec.ma_phieu, v_sec.ca, 'duyet_nghi', 'nghi', v_ly_do, v_uid);
    else
      if v_sec.trang_thai <> 'da_gui' then raise exception '% không ở trạng thái chờ duyệt.', v_label; end if;
      if p_hanh_dong = 'tra_ve' then
        update public.attendance_sheet_sections
          set trang_thai = 'tra_ve', tra_ve_ly_do = v_ly_do, tra_ve_luc = now(), tra_ve_boi = v_uid
          where id = v_sec.id;
        insert into public.notifications (factory_id, user_id, type, doc_id, doc_type, title, body, link)
        values (v_sec.factory_id, v_sec.truc_ca_user_id, 'diem_danh_tra_ve', v_sec.sheet_id, 'attendance_sheet',
                'Phiếu điểm danh bị trả về', v_label || ' — ' || v_ly_do,
                '/dashboard/attendance/shift?section=' || v_sec.id);
      else
        update public.attendance_sheet_sections set trang_thai = 'da_duyet', duyet_luc = now(), duyet_boi = v_uid where id = v_sec.id;
        for v_pair in
          select l.staff_id as sid from public.attendance_sheet_lines l where l.section_id = v_sec.id
          union
          select l.thay_the_staff_id from public.attendance_sheet_lines l
            where l.section_id = v_sec.id and l.diem_danh = 'vang' and l.thay_the_staff_id is not null
        loop
          v_pairs_staff := v_pairs_staff || v_pair.sid;
          v_pairs_ngay := v_pairs_ngay || v_sec.ngay;
        end loop;
      end if;
    end if;
    if not v_sec.sheet_id = any(v_sheet_ids) then v_sheet_ids := v_sheet_ids || v_sec.sheet_id; end if;
    v_sections := v_sections + 1;
  end loop;

  for i in 1 .. coalesce(array_length(v_pairs_staff, 1), 0) loop
    with src as (
      select l.id, l.diem_danh, l.xep_loai, l.vang_loai, l.ly_do, l.updated_at
      from public.attendance_sheet_lines l
      join public.attendance_sheet_sections sec on sec.id = l.section_id
      join public.attendance_daily_sheets s on s.id = sec.sheet_id
      where l.staff_id = v_pairs_staff[i] and s.ngay = v_pairs_ngay[i] and s.factory_id = v_fid and sec.trang_thai = 'da_duyet'
      union all
      select l.id, 'co', 'A', null, null, l.updated_at
      from public.attendance_sheet_lines l
      join public.attendance_sheet_sections sec on sec.id = l.section_id
      join public.attendance_daily_sheets s on s.id = sec.sheet_id
      where l.thay_the_staff_id = v_pairs_staff[i] and l.diem_danh = 'vang'
        and s.ngay = v_pairs_ngay[i] and s.factory_id = v_fid and sec.trang_thai = 'da_duyet'
    )
    select
      case when bool_or(src.diem_danh = 'co') then 'co_mat'
           when bool_or(src.vang_loai = 'khong_phep') then 'nghi_khong_phep'
           else 'nghi_co_phep' end,
      case when bool_or(src.diem_danh = 'co') then case when bool_or(src.xep_loai = 'B') then 'B' else 'A' end end,
      (array_agg(src.ly_do order by src.updated_at desc) filter (where src.vang_loai = 'khong_phep'))[1],
      (array_agg(src.id order by (src.diem_danh = 'co') desc, src.updated_at desc))[1]
      into v_new_status, v_new_xep, v_new_ly_do, v_line_id
    from src;
    if v_new_status is null then continue; end if;
    if v_new_status <> 'co_mat' then v_new_xep := null; end if;
    if v_new_status <> 'nghi_khong_phep' then v_new_ly_do := null; end if;

    select trang_thai, xep_loai, nguon, sheet_line_id into v_old
      from public.attendance_records
      where factory_id = v_fid and staff_id = v_pairs_staff[i] and ngay = v_pairs_ngay[i]
      for update;
    if found and v_old.nguon = 'bo_sung_tay' then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    insert into public.attendance_records (factory_id, staff_id, ngay, trang_thai, nguon, xep_loai, ly_do, updated_by, sheet_line_id)
    values (v_fid, v_pairs_staff[i], v_pairs_ngay[i], v_new_status, 'truc_ca', v_new_xep, v_new_ly_do, v_uid, v_line_id)
    on conflict (factory_id, staff_id, ngay) do update
      set trang_thai = excluded.trang_thai, nguon = excluded.nguon, xep_loai = excluded.xep_loai,
          ly_do = excluded.ly_do, dung_phep_thuong = false, updated_by = excluded.updated_by,
          sheet_line_id = excluded.sheet_line_id;
    insert into public.attendance_logs (factory_id, staff_id, ngay, hanh_dong, trang_thai_truoc, trang_thai_sau,
      xep_loai_truoc, xep_loai_sau, nguon_truoc, nguon_sau, ly_do, nguoi_thuc_hien_id)
    values (v_fid, v_pairs_staff[i], v_pairs_ngay[i], 'duyet_phieu',
            v_old.trang_thai, v_new_status, v_old.xep_loai, v_new_xep, v_old.nguon, 'truc_ca',
            'Duyệt phiếu điểm danh' || coalesce(' — ' || v_ly_do, ''), v_uid);
    v_records := v_records + 1;
  end loop;

  for i in 1 .. coalesce(array_length(v_sheet_ids, 1), 0) loop
    perform public.attendance_recompute_sheet(v_sheet_ids[i]);
  end loop;
  return jsonb_build_object('sections', v_sections, 'records', v_records, 'skipped_manual', v_skipped);
end $$;
revoke all on function public.attendance_review_sections(uuid[], text, text) from public, anon;
grant execute on function public.attendance_review_sections(uuid[], text, text) to authenticated;

-- ── 10. Ghi điểm QR người dùng đã chọn cho phiếu Ca/Tổ (gợi ý lần sau, đổi máy vẫn nhớ) ──
create or replace function public.attendance_section_set_qr_point(p_section_id uuid, p_qr_point_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_fid uuid := public.current_profile_factory_id();
begin
  if auth.uid() is null then raise exception 'Chưa đăng nhập.'; end if;
  if not public.attendance_can_shift() then return; end if;
  if p_qr_point_id is not null and not exists (
       select 1 from public.attendance_qr_points q where q.id = p_qr_point_id and q.factory_id = v_fid) then
    raise exception 'Điểm QR không hợp lệ.';
  end if;
  update public.attendance_sheet_sections
    set qr_point_id = p_qr_point_id, qr_point_set_by = auth.uid()
    where id = p_section_id and factory_id = v_fid
      and (qr_point_id is distinct from p_qr_point_id or qr_point_set_by is distinct from auth.uid());
end $$;
revoke all on function public.attendance_section_set_qr_point(uuid, uuid) from public, anon;
grant execute on function public.attendance_section_set_qr_point(uuid, uuid) to authenticated;

-- ── 11. Tính lại trạng thái mọi phiếu ngày theo quy tắc mới ──────────────────
do $$
declare r record;
begin
  for r in select id from public.attendance_daily_sheets loop
    perform public.attendance_recompute_sheet(r.id);
  end loop;
end $$;

-- Kiểm chứng:
--   select conname, pg_get_constraintdef(oid) from pg_constraint where conname = 'attendance_sheet_sections_trang_thai_check';
--   select proname from pg_proc where proname in ('attendance_mark_section_off', 'attendance_reopen_off_section',
--     'attendance_section_set_qr_point', 'attendance_recompute_staff_days_internal');
