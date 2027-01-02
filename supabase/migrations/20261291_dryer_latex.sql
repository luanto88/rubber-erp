-- Lò sấy Mủ nước (chạy song song lò Mủ tạp) + ghi cán mương cho phiếu F06.
-- Chạy tay trong Supabase SQL Editor, SAU 20261290, TRƯỚC khi đưa code lên. Chạy lại an toàn. Lò Mủ tạp đang chạy không bị ảnh hưởng.
begin;

-- 1. Cấu hình theo dây chuyền. Để trống = không dùng (Mủ tạp).
alter table public.dryer_line_configs
  add column if not exists banh_theo_loai     jsonb,     -- {"35":14,"33.33":15,"20":24} số bành đầy 1 thùng
  add column if not exists dung_sai_theo_loai jsonb,     -- {"20":0.01} kg; loại không có ở đây dùng can_dung_sai
  add column if not exists mc3_min numeric,
  add column if not exists mc3_max numeric,
  add column if not exists rao_min numeric,              -- thời gian để ráo (phút)
  add column if not exists rao_max numeric;
insert into public.dryer_line_configs (factory_id, day_chuyen, so_thung, banh_theo_loai, dung_sai_theo_loai, mc3_min, mc3_max, rao_min, rao_max)
  select distinct factory_id, 'Mủ nước', 18, '{"35":14,"33.33":15,"20":24}'::jsonb, '{"20":0.01}'::jsonb, 7.5, 10.5, 15, 60 from public.latex_tanks
  on conflict (factory_id, day_chuyen) do nothing;

-- 2. Kiện: loại bành (trống = loại mặc định của lò) + hồ khi 1 kiện lấy mủ 2 hồ
alter table public.dryer_kiens add column if not exists loai_banh numeric check (loai_banh > 0), add column if not exists phan text;

-- 3. Lần cán mương. Khoá theo (hồ, so_muong) vì dòng latex_tank_troughs được tạo lại mỗi lần lưu hồ.
create table if not exists public.dryer_troughs (
  id          uuid primary key,
  factory_id  uuid not null references public.factories(id),
  session_id  uuid not null references public.dryer_sessions(id),
  shift_idx   integer not null,
  ngan_id     uuid references public.ngans(id) on delete set null,
  so_muong    text not null,
  ho          text not null,
  muong       text not null,                                   -- số mương thực tế lúc ghi
  cast_at     timestamptz not null,
  mu          smallint not null check (mu between 1 and 4),    -- 1 vừa, 2 mềm, 3 cháo, 4 cứng
  mc3         numeric not null check (mc3 > 0),
  rao_phut    numeric not null check (rao_phut >= 0),
  created_by  uuid not null references auth.users(id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (ngan_id, so_muong)
);
create index if not exists idx_dryer_troughs_factory on public.dryer_troughs (factory_id, cast_at desc);
create index if not exists idx_dryer_troughs_session on public.dryer_troughs (session_id);
alter table public.dryer_troughs enable row level security;
revoke all on public.dryer_troughs from anon;
revoke insert, update, delete, truncate on public.dryer_troughs from authenticated;
drop policy if exists dryer_troughs_select on public.dryer_troughs;
create policy dryer_troughs_select on public.dryer_troughs for select to authenticated using (
  factory_id = public.current_profile_factory_id() and public.current_profile_role() is distinct from 'customer');

-- Giờ cán thực tế ở phiếu hồ luôn theo lần ghi ở lò, kể cả khi lưu lại hồ bằng số cũ
create or replace function public.dryer_trough_sync() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op <> 'INSERT' then
    update latex_tank_troughs tr set gio_can_thuc_te = null from latex_tanks t
      where t.id = tr.tank_id and t.ngan_id = old.ngan_id and tr.so_muong = old.so_muong;
  end if;
  if tg_op <> 'DELETE' then
    update latex_tank_troughs tr set gio_can_thuc_te = new.cast_at from latex_tanks t
      where t.id = tr.tank_id and t.ngan_id = new.ngan_id and tr.so_muong = new.so_muong;
  end if;
  return null;
end $$;
drop trigger if exists trg_dryer_trough_sync on public.dryer_troughs;
create trigger trg_dryer_trough_sync after insert or update or delete on public.dryer_troughs
  for each row execute function public.dryer_trough_sync();

create or replace function public.latex_trough_keep_cast() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.gio_can_thuc_te := coalesce((select d.cast_at from latex_tanks t join dryer_troughs d on d.ngan_id = t.ngan_id
    where t.id = new.tank_id and d.so_muong = new.so_muong), new.gio_can_thuc_te);
  return new;
end $$;
drop trigger if exists trg_latex_trough_keep_cast on public.latex_tank_troughs;
create trigger trg_latex_trough_keep_cast before insert on public.latex_tank_troughs
  for each row execute function public.latex_trough_keep_cast();

-- 4. dryer_commit: chép từ 20261290, thêm loai_banh / phan của kiện + ghi mương. Mọi lần sửa về sau chép từ file NÀY.
create or replace function public.dryer_commit(p_session_id uuid, p_version integer, p_actor uuid, p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_s       dryer_sessions;
  v_role    text;
  v_x       jsonb;
  v_draft   product_confirm_drafts;
  v_tx      lot_transactions;
  v_ids     uuid[];
  v_lot     uuid;
  v_tx_id   uuid;
  v_kien    text;
  v_keep    integer;
  v_n       integer;
  v_kg      numeric;
  v_lots    uuid[] := '{}';
  v_sent    jsonb := '[]'::jsonb;
begin
  select * into v_s from dryer_sessions where id = p_session_id for update;
  if not found then raise exception 'Không tìm thấy phiên lò sấy.'; end if;
  select role into v_role from profiles where id = p_actor and factory_id = v_s.factory_id and status = 'active';
  if not found then raise exception 'Tài khoản không thuộc nhà máy này hoặc đã khoá.'; end if;

  -- Mất mạng gửi lại: đã ghi rồi thì thôi
  if exists (select 1 from dryer_events where session_id = v_s.id and client_id = (p ->> 'clientId')::uuid) then
    return jsonb_build_object('replay', true, 'version', v_s.version, 'sent', '[]'::jsonb);
  end if;
  if v_s.trang_thai <> 'dang_chay' then raise exception 'Phiên lò đã tắt.'; end if;
  if v_s.version <> p_version then
    raise exception 'DRYER_VERSION: Lò vừa được người khác cập nhật (bản %).', v_s.version;
  end if;
  if dryer_ts((p ->> 'clientAt')::numeric) > now() + interval '1 minute' then
    raise exception 'Giờ thao tác ở tương lai — kiểm tra đồng hồ thiết bị.';
  end if;

  perform set_config('dryer.in_commit', '1', true);

  -- Kiện vừa quét: gắn nháp vào lò
  for v_x in select value from jsonb_array_elements(p -> 'attach') loop
    update product_confirm_drafts d set dryer_session_id = v_s.id
      where d.id = (v_x #>> '{}')::uuid and d.factory_id = v_s.factory_id and d.dryer_session_id is null
        and coalesce(d.day_chuyen, v_s.day_chuyen) = v_s.day_chuyen;
    if not found then raise exception 'Kiện quét không còn ở nháp, khác dây chuyền hoặc đã ở lò.'; end if;
  end loop;

  -- Xoá kiện quét dư (kèm nháp)
  for v_x in select value from jsonb_array_elements(p -> 'deleted') loop
    delete from dryer_kiens where id = (v_x #>> '{}')::uuid and session_id = v_s.id and sent_at is null;
    if not found then raise exception 'Kiện cần xoá không còn ở lò hoặc đã gửi.'; end if;
    delete from product_confirm_drafts where id = (v_x #>> '{}')::uuid and dryer_session_id = v_s.id;
  end loop;

  insert into dryer_kiens (id, session_id, factory_id, thu_tu, lo_key, lo, kien, banh, ca, shift_idx, scan_shift_idx,
                           manual, part, cont, re_ca, gate_at, sent_at, sent_exit, first_box, last_box, loai_banh, phan)
  select (k ->> 'id')::uuid, v_s.id, v_s.factory_id, (k ->> 'thuTu')::int, k ->> 'key', k ->> 'lo', k ->> 'kien', (k ->> 'banh')::int, k ->> 'ca',
         (k ->> 'shiftIdx')::int, (k ->> 'scanShiftIdx')::int,
         coalesce((k ->> 'manual')::boolean, false), coalesce((k ->> 'part')::boolean, false),
         coalesce((k ->> 'cont')::boolean, false), coalesce((k ->> 'reCa')::boolean, false),
         dryer_ts((k ->> 'gateAt')::numeric), dryer_ts((k ->> 'sentAt')::numeric), dryer_ts((k ->> 'sentExit')::numeric),
         (k ->> 'firstBox')::int, (k ->> 'lastBox')::int, (k ->> 'loaiBanh')::numeric, k ->> 'phan'
  from jsonb_array_elements(p -> 'kiens') k
  on conflict (id) do update set
    thu_tu = excluded.thu_tu, manual = excluded.manual, banh = excluded.banh, ca = excluded.ca, shift_idx = excluded.shift_idx,
    part = excluded.part, cont = excluded.cont, re_ca = excluded.re_ca, gate_at = excluded.gate_at,
    sent_at = excluded.sent_at, sent_exit = excluded.sent_exit, first_box = excluded.first_box, last_box = excluded.last_box
  where dryer_kiens.session_id = v_s.id;

  -- Gửi kiện: gọi lại submit_confirm_draft_batch từng kiện, đứng tên NGƯỜI QUÉT (2 người 2 điện thoại vẫn gửi được)
  for v_x in select value from jsonb_array_elements(p -> 'sends') loop
    if dryer_ts((v_x ->> 'exitAt')::numeric) > now() + interval '1 minute' then
      raise exception 'Kiện chưa ra lò, không gửi được.';
    end if;
    select * into v_draft from product_confirm_drafts
      where id = (v_x ->> 'id')::uuid and dryer_session_id = v_s.id for update;
    if not found then raise exception 'Nháp của kiện cần gửi không còn.'; end if;
    v_n := (v_x ->> 'banh')::int;
    if v_n > v_draft.so_banh then raise exception 'Kiện % lô % gửi nhiều hơn số bành đã quét.', v_draft.kien, v_draft.ma_lo; end if;

    -- Kiện vắt 2 ca: chỉ gửi phần ca này, phần còn lại ca sau quét lại tem (nháp mới)
    -- submit chép created_at của nháp sang quet_luc ⇒ đặt = giờ ra lò
    update product_confirm_drafts set so_banh = v_n, so_kg = public.product_banh_weight_kg(v_n, loai_banh), ca = v_x ->> 'ca',
        ngay_sx = (v_x ->> 'ngaySx')::date, created_at = dryer_ts((v_x ->> 'exitAt')::numeric)
      where id = v_draft.id;
    select coalesce(array_agg(t.id), '{}') into v_ids from lot_transactions t join lots l on l.id = t.lot_id
      where l.factory_id = v_s.factory_id and lower(trim(l.ma_lo)) = lower(trim(v_draft.ma_lo));
    select r.lot_id into v_lot from submit_confirm_draft_batch(array[v_draft.id], v_draft.created_by,
      jsonb_build_array(jsonb_build_object('draft_id', v_draft.id, 'max_per_kien', (v_x ->> 'maxPerKien')::int))) r;
    select t.id into v_tx_id from lot_transactions t where t.lot_id = v_lot and t.id <> all (v_ids);
    if v_tx_id is null then raise exception 'Không ghi được giao dịch của kiện % lô %.', v_draft.kien, v_draft.ma_lo; end if;
    update dryer_kiens set transaction_id = v_tx_id where id = v_draft.id;
    v_sent := v_sent || jsonb_build_object('id', v_draft.id, 'lotId', v_lot, 'transactionId', v_tx_id,
      'maLo', v_draft.ma_lo, 'loaiCsr', v_draft.loai_csr, 'isNewLot', v_draft.is_new_lot);
  end loop;

  -- Kiện ĐÃ gửi chuyển sang ca sau: cả kiện (restId null) hoặc tách giao dịch
  for v_x in select value from jsonb_array_elements(p -> 'moves') loop
    select t.* into v_tx from lot_transactions t join dryer_kiens k on k.transaction_id = t.id
      where k.id = (v_x ->> 'id')::uuid and k.session_id = v_s.id for update of t;
    if not found then raise exception 'Giao dịch của kiện cần đổi ca không còn.'; end if;
    if v_role is distinct from 'admin' and (
         product_shift_is_locked(v_s.factory_id, v_tx.ngay_nhap, v_tx.ca)
         or product_shift_is_locked(v_s.factory_id, (v_x ->> 'ngaySx')::date, v_x ->> 'ca')) then
      raise exception 'Ca % đã được phê duyệt — chỉ quản trị viên đổi được.', v_tx.ca;
    end if;
    if v_x ->> 'restId' is null then
      update lot_transactions set ca = v_x ->> 'ca', ngay_nhap = (v_x ->> 'ngaySx')::date where id = v_tx.id;
    else
      v_keep := (v_x ->> 'keepBanh')::int;
      if v_keep <= 0 or v_keep >= v_tx.so_banh then raise exception 'Số bành tách ca không hợp lệ.'; end if;
      select k.kien into v_kien from dryer_kiens k where k.id = (v_x ->> 'id')::uuid;
      v_kien := 'kien_' || lower(v_kien);
      if (to_jsonb(v_tx) ->> v_kien)::numeric <> v_tx.so_banh then
        raise exception 'Giao dịch gồm nhiều kiện, không tách ca được.';
      end if;
      v_kg := round(v_tx.so_kg * v_keep / v_tx.so_banh, 2);
      v_tx_id := gen_random_uuid();
      insert into lot_transactions
        select (jsonb_populate_record(v_tx, jsonb_build_object('id', v_tx_id, v_kien, v_tx.so_banh - v_keep,
          'so_banh', v_tx.so_banh - v_keep, 'so_kg', v_tx.so_kg - v_kg, 'ca', v_x ->> 'ca', 'ngay_nhap', v_x ->> 'ngaySx', 'nap', '{}'::jsonb))).*;
      execute format('update lot_transactions set %I = $1, so_banh = $1, so_kg = $2 where id = $3', v_kien)
        using v_keep, v_kg, v_tx.id;
      update dryer_kiens set transaction_id = v_tx_id where id = (v_x ->> 'restId')::uuid and session_id = v_s.id;
    end if;
    v_lots := v_lots || v_tx.lot_id;
  end loop;

  -- Tính lại giờ ra lò kiện đã gửi (ngưng lùi / đổi thùng / tách ca)
  for v_x in select value from jsonb_array_elements(p -> 'retimes') loop
    select t.* into v_tx from lot_transactions t join dryer_kiens k on k.transaction_id = t.id
      where k.id = (v_x ->> 'id')::uuid and k.session_id = v_s.id for update of t;
    continue when not found;   -- giao dịch đã bị quản trị viên xoá
    if v_role is distinct from 'admin' and product_shift_is_locked(v_s.factory_id, v_tx.ngay_nhap, v_tx.ca) then
      raise exception 'Ca % đã được phê duyệt — chỉ quản trị viên đổi giờ ra lò.', v_tx.ca;
    end if;
    update lot_transactions set quet_luc = dryer_ts((v_x ->> 'exitAt')::numeric) where id = v_tx.id;
  end loop;
  -- Phần kiện ca sau của giao dịch vừa tách giữ giờ thùng cuối của chính nó
  update lot_transactions t set quet_luc = k.sent_exit
    from dryer_kiens k, jsonb_array_elements(p -> 'moves') m
    where k.id = (m ->> 'restId')::uuid and t.id = k.transaction_id;

  for v_lot in select distinct unnest(v_lots) loop
    perform sync_lot_master_snapshot(v_lot);
  end loop;

  insert into dryer_box_qc (session_id, box, factory_id, cut_ok, cut_n, reweigh_kg, reweigh_manual, fe_ok, nonfe_ok, sus_ok, metal_n, com, updated_by)
  select v_s.id, (q ->> 'box')::int, v_s.factory_id, (q ->> 'cut')::boolean, (q ->> 'cutN')::int, (q ->> 'kg')::numeric,
         coalesce((q ->> 'kgManual')::boolean, false),
         (q ->> 'fe')::boolean, (q ->> 'nonfe')::boolean, (q ->> 'sus')::boolean, (q ->> 'metN')::int, coalesce((q ->> 'com')::int, 2), p_actor
  from jsonb_array_elements(p -> 'qc') q
  on conflict (session_id, box) do update set
    cut_ok = excluded.cut_ok, cut_n = excluded.cut_n, reweigh_kg = excluded.reweigh_kg, reweigh_manual = excluded.reweigh_manual, fe_ok = excluded.fe_ok,
    nonfe_ok = excluded.nonfe_ok, sus_ok = excluded.sus_ok, metal_n = excluded.metal_n, com = excluded.com,
    updated_by = excluded.updated_by, updated_at = now();

  insert into dryer_gates (session_id, factory_id, kien_id, shift_idx, lo_key, data, checked_by, checked_at)
  select v_s.id, v_s.factory_id, (g ->> 'id')::uuid, (g ->> 'shiftIdx')::int, g ->> 'key', g - 'id', p_actor, dryer_ts((g ->> 'at')::numeric)
  from jsonb_array_elements(p -> 'gates') g;

  -- Mủ nước: ghi / sửa / xoá 1 lần cán mương (chỉ của ca đang chạy)
  if jsonb_typeof(p -> 'trough') = 'object' then
    v_x := p -> 'trough';
    insert into dryer_troughs (id, factory_id, session_id, shift_idx, ngan_id, so_muong, ho, muong, cast_at, mu, mc3, rao_phut, created_by)
      select (v_x ->> 'id')::uuid, v_s.factory_id, v_s.id, (v_x ->> 'shiftIdx')::int, t.ngan_id, tr.so_muong, t.ma_ho,
             coalesce(tr.ma_muong, tr.so_muong), dryer_ts((v_x ->> 'at')::numeric), (v_x ->> 'mu')::smallint, (v_x ->> 'mc3')::numeric,
             (v_x ->> 'raoMs')::numeric / 60000, p_actor
      from latex_tanks t join latex_tank_troughs tr on tr.tank_id = t.id
      where t.factory_id = v_s.factory_id and t.ngan_id::text || ':' || tr.so_muong = v_x ->> 'troughId'
    on conflict (id) do update set
      ngan_id = excluded.ngan_id, so_muong = excluded.so_muong, ho = excluded.ho, muong = excluded.muong, cast_at = excluded.cast_at,
      mu = excluded.mu, mc3 = excluded.mc3, rao_phut = excluded.rao_phut, updated_at = now()
      where dryer_troughs.session_id = v_s.id and dryer_troughs.shift_idx = excluded.shift_idx;
    if not found then raise exception 'Không còn mương này ở hồ, hoặc ca ghi mương đã chốt.'; end if;
  end if;
  if p ->> 'troughDel' is not null then
    delete from dryer_troughs where id = (p ->> 'troughDel')::uuid and session_id = v_s.id and shift_idx = (v_s.state ->> 'shiftIdx')::int;
    if not found then raise exception 'Không còn lần ghi mương này, hoặc ca đã chốt.'; end if;
  end if;

  if jsonb_typeof(p -> 'shift') = 'object' then
    v_x := p -> 'shift';
    insert into dryer_shifts (session_id, factory_id, day_chuyen, shift_idx, ca, ngay_sx, base, to_box, f05, f13, closed_by)
      values (v_s.id, v_s.factory_id, v_s.day_chuyen, (v_x ->> 'shiftIdx')::int, v_x ->> 'ca', (v_x ->> 'ngaySx')::date,
              (v_x ->> 'base')::int, (v_x ->> 'to')::int, v_x -> 'f05', v_x -> 'f13', p_actor);
  end if;

  update dryer_sessions set
    state = p -> 'state', ngay_sx = (p ->> 'ngaySx')::date, version = version + 1, updated_at = now(),
    trang_thai = case when (p ->> 'close')::boolean then 'da_dong' else trang_thai end,
    closed_by = case when (p ->> 'close')::boolean then p_actor end,
    closed_at = case when (p ->> 'close')::boolean then now() end
    where id = v_s.id;
  insert into dryer_events (session_id, factory_id, client_id, kind, detail, version, actor_id, client_at)
    values (v_s.id, v_s.factory_id, (p ->> 'clientId')::uuid, p ->> 'kind', coalesce(p -> 'detail', '{}'::jsonb),
            v_s.version + 1, p_actor, dryer_ts((p ->> 'clientAt')::numeric));

  perform set_config('dryer.in_commit', '', true);
  return jsonb_build_object('replay', false, 'version', v_s.version + 1, 'sent', v_sent);
end $$;

revoke all on function public.dryer_commit(uuid, integer, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.dryer_commit(uuid, integer, uuid, jsonb) to service_role;

-- 5. 2 lò chốt ca riêng ⇒ khoá sửa kiện sau Kết thúc ca xét theo dây chuyền (trước đây chỉ xét ngày + ca)
create or replace function public.dryer_shift_is_closed(p_factory_id uuid, p_ngay date, p_ca text, p_day_chuyen text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from dryer_shifts s where s.factory_id = p_factory_id and s.ngay_sx = p_ngay and s.ca = p_ca and s.day_chuyen = p_day_chuyen);
$$;
revoke all on function public.dryer_shift_is_closed(uuid, date, text, text) from public, anon, authenticated;
grant execute on function public.dryer_shift_is_closed(uuid, date, text, text) to service_role;

-- 2 hàm dưới chép từ 20261286 (đổi cách xét ca đã chốt; kg của bành 33,33 tính theo 100/3). Mọi lần sửa về sau chép từ file NÀY.
create or replace function public.dryer_edit_kien(
  p_session_id uuid, p_version integer, p_actor uuid, p jsonb, p_kien_id uuid, p_info jsonb
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_s        dryer_sessions;
  v_role     text;
  v_d        product_confirm_drafts;
  v_lot      lots;
  v_has_tx   boolean := false;
  v_boc      text := nullif(btrim(coalesce(p_info ->> 'boc', '')), '');
  v_tham     text := nullif(btrim(coalesce(p_info ->> 'tham', '')), '');
  v_pallet   text[];
  v_banh     integer := (p_info ->> 'banh')::int;
  v_boc_chg  boolean;
  v_tham_chg boolean;
  v_ca_khoa  text;
  v_boss     boolean;       -- quản trị viên hoặc Giám đốc / Phó giám đốc nhà máy
begin
  select * into v_s from dryer_sessions where id = p_session_id for update;
  if not found then raise exception 'Không tìm thấy phiên lò sấy.'; end if;
  -- Mất mạng gửi lại: đã ghi rồi thì không ghi đè lên sửa đổi mới hơn
  if exists (select 1 from dryer_events where session_id = v_s.id and client_id = (p ->> 'clientId')::uuid) then
    return jsonb_build_object('replay', true, 'version', v_s.version, 'sent', '[]'::jsonb);
  end if;
  select role into v_role from profiles where id = p_actor and factory_id = v_s.factory_id and status = 'active';
  if not found then raise exception 'Tài khoản không thuộc nhà máy này hoặc đã khoá.'; end if;
  select * into v_d from product_confirm_drafts where id = p_kien_id and dryer_session_id = v_s.id;
  if not found then raise exception 'Kiện vừa ra lò và đã gửi, hoặc đã bị xoá — mở lại để sửa.'; end if;
  perform pg_advisory_xact_lock(hashtext(v_s.factory_id::text || ':' || v_d.ma_lo));
  select * into v_d from product_confirm_drafts where id = p_kien_id for update;
  v_boss := v_role is not distinct from 'admin' or product_is_plant_director(v_s.factory_id, p_actor);
  if not v_boss and v_d.created_by is distinct from p_actor then
    raise exception 'Chỉ người quét kiện, Giám đốc / Phó giám đốc nhà máy hoặc quản trị viên sửa được kiện này.';
  end if;

  select array_agg(x) into v_pallet from jsonb_array_elements_text(coalesce(p_info -> 'pallet', '[]'::jsonb)) x;
  if v_boc is null then raise exception 'Chưa chọn bọc.'; end if;
  if v_pallet is null then raise exception 'Chưa chọn loại pallet.'; end if;
  if coalesce(v_banh, 0) < 1 then raise exception 'Số bành phải lớn hơn 0.'; end if;
  v_boc_chg  := v_boc is distinct from v_d.boc;
  v_tham_chg := v_tham is not null and v_tham is distinct from v_d.tham;

  select l.* into v_lot from lots l
    where l.factory_id = v_s.factory_id and lower(trim(l.ma_lo)) = lower(trim(v_d.ma_lo)) and l.loai_csr = v_d.loai_csr
    order by l.created_at desc limit 1 for update;
  if found then
    select exists (select 1 from lot_transactions t where t.lot_id = v_lot.id) into v_has_tx;
  end if;

  if v_has_tx and (v_boc_chg or v_tham_chg) then
    if not v_boss then
      select t.ca || ' ngày ' || to_char(t.ngay_nhap, 'DD/MM') into v_ca_khoa from lot_transactions t
        where t.lot_id = v_lot.id and dryer_shift_is_closed(v_s.factory_id, t.ngay_nhap, t.ca, v_s.day_chuyen) limit 1;
      if v_ca_khoa is not null then
        raise exception 'Lô % có kiện thuộc ca % đã kết thúc — Giám đốc / Phó giám đốc nhà máy hoặc quản trị viên mới đổi được bọc / thảm.', v_lot.ma_lo, v_ca_khoa;
      end if;
    end if;
    if v_lot.trang_thai = 'Xuất hàng' then raise exception 'Lô % đã xuất hàng, không đổi được bọc / thảm.', v_lot.ma_lo; end if;
    if v_boc_chg and exists (select 1 from lot_transactions t where t.lot_id = v_lot.id and coalesce(t.boc, v_lot.boc) is distinct from v_lot.boc) then
      raise exception 'Lô % đang có kiện khác bọc (đã Thay bọc) — sửa ở trang Thành phẩm.', v_lot.ma_lo;
    end if;
    if v_role is distinct from 'admin' then
      select t.ca || ' ngày ' || to_char(t.ngay_nhap, 'DD/MM') into v_ca_khoa from lot_transactions t
        where t.lot_id = v_lot.id and product_shift_is_locked(v_s.factory_id, t.ngay_nhap, t.ca) limit 1;
      if v_ca_khoa is not null then
        raise exception 'Lô % có kiện thuộc ca % đã phê duyệt — quản trị viên mới đổi được bọc / thảm.', v_lot.ma_lo, v_ca_khoa;
      end if;
    end if;
    if v_boc_chg then update lot_transactions t set boc = v_boc where t.lot_id = v_lot.id; end if;
    update lots l set boc = v_boc, tham = coalesce(v_tham, l.tham) where l.id = v_lot.id;
    perform sync_lot_master_snapshot(v_lot.id);
    insert into lot_admin_edits (factory_id, lot_id, loai, actor_id, ly_do, truoc, sau)
      values (v_s.factory_id, v_lot.id, 'sua_giao_dich', p_actor, 'Sửa kiện ' || v_d.kien || ' ở màn Lò sấy',
              jsonb_build_object('boc', v_lot.boc, 'tham', v_lot.tham),
              jsonb_build_object('boc', v_boc, 'tham', coalesce(v_tham, v_lot.tham), 'boc_lan_ca_lo', v_boc_chg));
  end if;
  if v_has_tx and exists (
      select 1 from lot_transactions t where t.lot_id = v_lot.id and (to_jsonb(t) ->> ('kien_' || lower(v_d.kien)))::numeric > 0
        and coalesce(array_length(t.pallet, 1), 0) > 0 and t.pallet is distinct from v_pallet) then
    raise exception 'Kiện % lô % đã có phần gửi với pallet khác — sửa pallet ở phần đã gửi trước.', v_d.kien, v_d.ma_lo;
  end if;

  if v_boc_chg then
    update lot_prediction_lots l set boc = v_boc
      where l.factory_id = v_s.factory_id and l.ma_lo = v_d.ma_lo and l.loai_csr = v_d.loai_csr and l.trang_thai <> 'Hủy';
  end if;
  if v_boc_chg or v_tham_chg then
    update product_confirm_drafts d set boc = v_boc, tham = coalesce(v_tham, d.tham)
      where d.factory_id = v_s.factory_id and d.ma_lo = v_d.ma_lo and d.loai_csr = v_d.loai_csr;
  end if;
  update product_confirm_drafts d set pallet = v_pallet, nap = nullif(btrim(coalesce(p_info ->> 'nap', '')), '')
    where d.factory_id = v_s.factory_id and d.ma_lo = v_d.ma_lo and d.loai_csr = v_d.loai_csr and d.kien = v_d.kien;

  perform set_config('dryer.in_commit', '1', true);
  update product_confirm_drafts d set so_banh = v_banh, so_kg = product_banh_weight_kg(v_banh, d.loai_banh),
      chi_thi = nullif(btrim(coalesce(p_info ->> 'chiThi', '')), ''), ghi_chu_quet = nullif(btrim(coalesce(p_info ->> 'ghiChuQuet', '')), '')
    where d.id = v_d.id;

  -- Kiểm version, ghi cách xếp thùng + nhật ký; lỗi thì huỷ cả phần trên
  return dryer_commit(p_session_id, p_version, p_actor, p);
end $$;
revoke all on function public.dryer_edit_kien(uuid, integer, uuid, jsonb, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.dryer_edit_kien(uuid, integer, uuid, jsonb, uuid, jsonb) to service_role;

create or replace function public.shift_update_lot_transaction_info(
  p_tx_id uuid, p_actor_id uuid, p_ca text, p_boc text, p_pallet text[], p_chi_thi text, p_tham text, p_ghi_chu_quet text,
  p_nap jsonb, p_ly_do text
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_tx      lot_transactions;
  v_lot     lots;
  v_role    text;
  v_boc     text := nullif(btrim(coalesce(p_boc, '')), '');
  v_tham    text := nullif(btrim(coalesce(p_tham, '')), '');
  v_note    text := nullif(btrim(coalesce(p_ghi_chu_quet, '')), '');
  v_chi_thi text := nullif(btrim(coalesce(p_chi_thi, '')), '');
  v_pallet  text[] := coalesce(p_pallet, '{}');
  v_kien    integer[];
  v_letter  text;          -- kiện duy nhất của giao dịch; NULL = dòng nhập tay gồm nhiều kiện
  v_nap     jsonb;
  v_old_boc text;
  v_boc_chg boolean;
  v_pal_chg boolean;
  v_tham_chg boolean;
  v_uniform boolean;
  v_same    uuid[];        -- các giao dịch của cùng kiện (kiện chia 2 ca có 2 giao dịch)
  v_touch   uuid[];
  v_ca_khoa text;
  v_line    text;          -- dây chuyền của lô: 2 lò chốt ca riêng
  v_boss    boolean;       -- quản trị viên hoặc Giám đốc / Phó giám đốc nhà máy
begin
  if coalesce(p_ca, '') not in ('A', 'B', 'C') then raise exception 'Chọn ca sản xuất.'; end if;
  select t.* into v_tx from lot_transactions t where t.id = p_tx_id;
  if not found then raise exception 'Không tìm thấy giao dịch cần sửa.'; end if;
  select l.* into v_lot from lots l where l.id = v_tx.lot_id;
  select role into v_role from profiles where id = p_actor_id and factory_id = v_lot.factory_id and status = 'active';
  if not found then raise exception 'Giao dịch không thuộc nhà máy hiện tại.'; end if;

  perform pg_advisory_xact_lock(hashtext(v_lot.factory_id::text || ':' || v_lot.ma_lo));
  select l.* into v_lot from lots l where l.id = v_lot.id for update;
  select t.* into v_tx from lot_transactions t where t.id = p_tx_id for update;
  if not found then raise exception 'Không tìm thấy giao dịch cần sửa.'; end if;

  v_line := coalesce(nullif(v_lot.day_chuyen, ''), case when v_lot.loai_csr ~ '(10|20)$' then 'Mủ tạp' else 'Mủ nước' end);
  v_boss := v_role is not distinct from 'admin' or product_is_plant_director(v_lot.factory_id, p_actor_id);
  if v_role is distinct from 'admin' then
    if not exists (select 1 from dryer_kiens k where k.transaction_id = v_tx.id)
       or (v_tx.created_by is distinct from p_actor_id and not v_boss) then
      raise exception 'Chỉ người quét kiện, Giám đốc / Phó giám đốc nhà máy hoặc quản trị viên sửa được kiện đã gửi.';
    end if;
    if product_shift_is_locked(v_lot.factory_id, v_tx.ngay_nhap, v_tx.ca) or product_shift_is_locked(v_lot.factory_id, v_tx.ngay_nhap, p_ca) then
      raise exception 'Ca đã được phê duyệt — chỉ quản trị viên sửa được.';
    end if;
    if not v_boss and (dryer_shift_is_closed(v_lot.factory_id, v_tx.ngay_nhap, v_tx.ca, v_line) or dryer_shift_is_closed(v_lot.factory_id, v_tx.ngay_nhap, p_ca, v_line)) then
      raise exception 'Ca đã kết thúc — Giám đốc / Phó giám đốc nhà máy hoặc quản trị viên mới sửa được.';
    end if;
    if v_lot.trang_thai = 'Xuất hàng' then raise exception 'Lô % đã xuất hàng, không sửa được.', v_lot.ma_lo; end if;
  elsif v_lot.trang_thai = 'Xuất hàng' and exists (
      select 1 from qc_results q where q.factory_id = v_lot.factory_id and (q.lot_id = v_lot.id or (q.lot_id is null and q.ma_lo = v_lot.ma_lo))) then
    raise exception 'Lô % đã Xuất hàng và đã có phiếu kiểm nghiệm, không thể sửa.', v_lot.ma_lo;
  end if;

  v_kien := array[coalesce(v_tx.kien_a, 0)::int, coalesce(v_tx.kien_b, 0)::int, coalesce(v_tx.kien_c, 0)::int, coalesce(v_tx.kien_d, 0)::int];
  if (select count(*) from unnest(v_kien) x where x > 0) = 1 then
    select substr('abcd', i, 1) into v_letter from generate_series(1, 4) i where v_kien[i] > 0;
  end if;
  select array_agg(t.id) into v_same from lot_transactions t
    where t.lot_id = v_lot.id and (t.id = v_tx.id or (v_letter is not null
      and (to_jsonb(t) ->> ('kien_' || v_letter))::numeric > 0 and (to_jsonb(t) ->> ('kien_' || v_letter))::numeric = t.so_banh));
  v_nap := lot_nap_sanitize(v_lot.factory_id, coalesce(p_nap, v_tx.nap, '{}'::jsonb), v_kien, v_pallet);

  v_old_boc  := coalesce(v_tx.boc, v_lot.boc);
  v_boc_chg  := v_boc is not null and v_boc is distinct from v_old_boc;
  v_pal_chg  := v_pallet is distinct from coalesce(v_tx.pallet, '{}');
  v_tham_chg := v_tham is not null and v_tham is distinct from v_lot.tham;
  if not (v_boc_chg or v_pal_chg or v_tham_chg or p_ca is distinct from v_tx.ca or v_note is distinct from v_tx.ghi_chu_quet
          or v_chi_thi is distinct from v_tx.chi_thi or v_nap is distinct from coalesce(v_tx.nap, '{}'::jsonb)) then
    return;
  end if;

  -- Lô đang đồng nhất 1 bọc ⇒ đổi cả lô (khi sản xuất 1 lô chỉ 1 loại bọc); lô đã Thay bọc từng kiện ⇒ chỉ kiện này
  select not exists (select 1 from lot_transactions t where t.lot_id = v_lot.id and coalesce(t.boc, v_lot.boc) is distinct from v_old_boc) into v_uniform;
  -- Đổi bọc / thảm cả lô, pallet cả kiện: không được chạm phần đã nằm trong ca đã phê duyệt
  v_touch := case when v_tham_chg or (v_boc_chg and v_uniform) then (select array_agg(t.id) from lot_transactions t where t.lot_id = v_lot.id)
                  when v_boc_chg or v_pal_chg then v_same else '{}' end;
  if v_role is distinct from 'admin' then
    select t.ca || ' ngày ' || to_char(t.ngay_nhap, 'DD/MM') into v_ca_khoa from lot_transactions t
      where t.id = any (v_touch) and product_shift_is_locked(v_lot.factory_id, t.ngay_nhap, t.ca) limit 1;
    if v_ca_khoa is not null then
      raise exception 'Lô % có kiện thuộc ca % đã phê duyệt — quản trị viên mới đổi được bọc / pallet / thảm.', v_lot.ma_lo, v_ca_khoa;
    end if;
    if not v_boss then
      select t.ca || ' ngày ' || to_char(t.ngay_nhap, 'DD/MM') into v_ca_khoa from lot_transactions t
        where t.id = any (v_touch) and dryer_shift_is_closed(v_lot.factory_id, t.ngay_nhap, t.ca, v_line) limit 1;
      if v_ca_khoa is not null then
        raise exception 'Lô % có kiện thuộc ca % đã kết thúc — Giám đốc / Phó giám đốc nhà máy hoặc quản trị viên mới đổi được bọc / pallet / thảm.', v_lot.ma_lo, v_ca_khoa;
      end if;
    end if;
  end if;

  if v_boc_chg then
    update lot_transactions t set boc = v_boc where t.id = any (v_same) or (v_uniform and t.lot_id = v_lot.id);
    if v_uniform then
      update lots l set boc = v_boc where l.id = v_lot.id;
      update lot_prediction_lots p set boc = v_boc
        where p.factory_id = v_lot.factory_id and p.ma_lo = v_lot.ma_lo and p.loai_csr = v_lot.loai_csr and p.trang_thai <> 'Hủy';
      update product_confirm_drafts d set boc = v_boc
        where d.factory_id = v_lot.factory_id and d.ma_lo = v_lot.ma_lo and d.loai_csr = v_lot.loai_csr;
    end if;
  end if;
  if v_pal_chg then
    update lot_transactions t set pallet = v_pallet where t.id = any (v_same);
    if v_letter is not null then   -- phần kiện còn trong lò phải cùng pallet, nếu không lúc gửi bị từ chối
      update product_confirm_drafts d set pallet = v_pallet
        where d.factory_id = v_lot.factory_id and d.ma_lo = v_lot.ma_lo and d.loai_csr = v_lot.loai_csr and lower(d.kien) = v_letter;
    end if;
  end if;
  update lot_transactions t set ca = p_ca, chi_thi = v_chi_thi, ghi_chu_quet = v_note, nap = v_nap where t.id = v_tx.id;
  if v_tham_chg then
    update lots l set tham = v_tham where l.id = v_lot.id;
    update product_confirm_drafts d set tham = v_tham
      where d.factory_id = v_lot.factory_id and d.ma_lo = v_lot.ma_lo and d.loai_csr = v_lot.loai_csr;
  end if;
  if v_note is distinct from v_tx.ghi_chu_quet then
    update lots l set ghi_chu_quet = (select string_agg(x.n, '; ' order by x.at) from (
        select btrim(t.ghi_chu_quet) n, min(t.created_at) at from lot_transactions t
        where t.lot_id = v_lot.id and btrim(coalesce(t.ghi_chu_quet, '')) <> '' group by 1) x)
      where l.id = v_lot.id;
  end if;
  perform sync_lot_master_snapshot(v_lot.id);

  insert into lot_admin_edits (factory_id, lot_id, transaction_id, loai, actor_id, ly_do, truoc, sau)
  values (v_lot.factory_id, v_lot.id, v_tx.id, 'sua_giao_dich', p_actor_id, coalesce(nullif(btrim(p_ly_do), ''), case when v_tx.created_by = p_actor_id then 'Trực ca sửa thông tin kiện' else 'Ban giám đốc sửa thông tin kiện' end),
    jsonb_build_object('ca', v_tx.ca, 'boc', v_old_boc, 'pallet', to_jsonb(v_tx.pallet), 'chi_thi', v_tx.chi_thi, 'tham', v_lot.tham,
                       'ghi_chu_quet', v_tx.ghi_chu_quet, 'nap', v_tx.nap),
    jsonb_build_object('ca', p_ca, 'boc', coalesce(v_boc, v_old_boc), 'pallet', to_jsonb(v_pallet), 'chi_thi', v_chi_thi,
                       'tham', coalesce(v_tham, v_lot.tham), 'ghi_chu_quet', v_note, 'nap', v_nap, 'boc_lan_ca_lo', v_boc_chg and v_uniform));
end $$;
revoke all on function public.shift_update_lot_transaction_info(uuid, uuid, text, text, text[], text, text, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.shift_update_lot_transaction_info(uuid, uuid, text, text, text[], text, text, text, jsonb, text) to service_role;

drop function if exists public.dryer_shift_is_closed(uuid, date, text);

-- 6. Phiếu: thêm F06 (theo dõi cán sấy Mủ nước) và F13 riêng của lò Mủ nước
do $$
declare r record;
begin
  for r in
    select conrelid::regclass as tbl, conname from pg_constraint
    where conrelid in ('public.approval_snapshots'::regclass, 'public.iso_generated_records'::regclass)
      and contype = 'c' and pg_get_constraintdef(oid) ~ '\mloai\M'
  loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
  end loop;
end $$;
alter table public.approval_snapshots add constraint approval_snapshots_loai_check check (loai in (
  'dispatch', 'output_day', 'export_order', 'inventory_receipt', 'inventory_issue', 'inventory_transfer',
  'latex_f04', 'dryer_f05', 'dryer_f13', 'dryer_f06', 'dryer_f13_mn'
));
alter table public.iso_generated_records add constraint iso_generated_records_loai_check check (loai in (
  'F01', 'F02', 'F04', 'F05', 'F06', 'F09', 'F11', 'F12', 'F13', 'F14'
));

commit;
notify pgrst, 'reload schema';

-- Kiểm sau khi chạy (phải ra 1 dòng: 18 | t | 3):
-- select (select max(so_thung) from dryer_line_configs where day_chuyen = 'Mủ nước') so_thung,
--        (select relrowsecurity from pg_class where oid = 'dryer_troughs'::regclass) rls,
--        (select count(*) from pg_proc where proname in ('dryer_commit', 'dryer_edit_kien', 'dryer_shift_is_closed')) so_ham;
