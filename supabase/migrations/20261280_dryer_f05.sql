-- Lò sấy Mủ tạp + F05 / F13 — Bước 4 (2026-12-24).
-- Chạy tay trong Supabase SQL Editor, SAU 20261279, TRƯỚC khi deploy màn Lò sấy (Bước 5). Idempotent.
--
-- Nguyên tắc: phân bổ kiện + giờ ra lò tính bằng engine src/lib/dryer/pacing.ts ở server action. SQL KHÔNG tính lại,
-- chỉ ghi gói do src/lib/dryer/commit.ts dựng, trọn trong 1 giao dịch (dryer_commit).
-- KHÔNG sửa submit_confirm_draft_batch (bản mới nhất vẫn là 20261270): dryer_commit gọi lại hàm đó cho từng kiện.

begin;

-- 1. Bảng ------------------------------------------------------------------------------
-- Chưa có dòng ⇒ app dùng DEFAULT_DRYER_CONFIG trong pacing.ts (mặc định dưới đây phải khớp).
create table if not exists public.dryer_line_configs (
  factory_id    uuid not null references public.factories(id),
  day_chuyen    text not null,
  so_thung      integer not null default 30 check (so_thung between 1 and 200),
  banh_mac_dinh integer not null default 14 check (banh_mac_dinh > 0),
  banh_chuan    integer not null default 15,
  banh_max      integer not null default 18,
  max_cho       integer not null default 8 check (max_cho > 0),
  so_hoc        integer not null default 28 check (so_hoc > 0),
  loai_banh     numeric not null default 35 check (loai_banh > 0),
  boc_kg        numeric not null default 0.04,
  can_dung_sai  numeric not null default 0.02 check (can_dung_sai >= 0),
  temp_tol      numeric not null default 2 check (temp_tol >= 0),
  mc2_min       numeric not null default 11,
  mc2_max       numeric not null default 13,
  mc5_min       numeric not null default 10,
  mc5_max       numeric not null default 12,
  metal_samples jsonb not null default '{"fe":"2.0","nonfe":"2.5","sus":"3.0"}'::jsonb,
  updated_at    timestamptz not null default now(),
  primary key (factory_id, day_chuyen),
  check (banh_mac_dinh <= banh_max and banh_chuan <= banh_max)
);

-- 1 phiên = từ lúc nạp lò tới khi TẮT LÒ hết mùa. Nghỉ đêm / hư máy / cuối tuần = lần ngưng, KHÔNG đóng phiên.
create table if not exists public.dryer_sessions (
  id          uuid primary key default gen_random_uuid(),
  factory_id  uuid not null references public.factories(id),
  day_chuyen  text not null,
  trang_thai  text not null default 'dang_chay' check (trang_thai in ('dang_chay', 'da_dong')),
  version     integer not null default 1,
  state       jsonb not null,              -- DryerState (pacing.ts)
  ngay_sx     date not null,               -- ngày SX của ca đang chạy
  opened_by   uuid not null references auth.users(id),
  opened_at   timestamptz not null default now(),
  closed_by   uuid references auth.users(id),
  closed_at   timestamptz,
  updated_at  timestamptz not null default now()
);
create unique index if not exists uniq_dryer_sessions_running
  on public.dryer_sessions (factory_id, day_chuyen) where trang_thai = 'dang_chay';

-- Kiện trên lò. id = id nháp product_confirm_drafts khi chưa gửi.
create table if not exists public.dryer_kiens (
  id              uuid primary key,
  session_id      uuid not null references public.dryer_sessions(id),
  factory_id      uuid not null references public.factories(id),
  thu_tu          integer not null,
  lo              text not null,
  kien            text not null check (kien in ('A', 'B', 'C', 'D')),
  banh            integer not null check (banh > 0),
  ca              text not null,
  shift_idx       integer not null,
  scan_shift_idx  integer not null,
  manual          boolean not null default false,  -- lô ngoại lệ: chỉ nhận bành gán tay
  part            boolean not null default false,
  cont            boolean not null default false,
  re_ca           boolean not null default false,
  gate_at         timestamptz,
  sent_at         timestamptz,
  sent_exit       timestamptz,
  first_box       integer,
  last_box        integer,
  transaction_id  uuid references public.lot_transactions(id) on delete set null
);
create index if not exists idx_dryer_kiens_session on public.dryer_kiens (session_id, shift_idx);
create index if not exists idx_dryer_kiens_tx on public.dryer_kiens (transaction_id) where transaction_id is not null;

-- Kiểm tra chất lượng thùng. Không có dòng = mặc định (Đạt, số cân ĐIỀN SẴN); có dòng = trực ca đã nhập.
create table if not exists public.dryer_box_qc (
  session_id  uuid not null references public.dryer_sessions(id),
  box         integer not null check (box > 0),
  factory_id  uuid not null references public.factories(id),
  cut_ok      boolean not null,
  cut_n       integer not null check (cut_n >= 0),
  reweigh_kg  numeric not null check (reweigh_kg > 0),
  fe_ok       boolean not null,
  nonfe_ok    boolean not null,
  sus_ok      boolean not null,
  metal_n     integer not null check (metal_n >= 0),
  updated_by  uuid not null references auth.users(id),
  updated_at  timestamptz not null default now(),
  primary key (session_id, box)
);

-- KT thiết bị: 1 dòng / lần (F13)
create table if not exists public.dryer_gates (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null references public.dryer_sessions(id),
  factory_id  uuid not null references public.factories(id),
  kien_id     uuid references public.dryer_kiens(id) on delete set null,
  shift_idx   integer not null,
  data        jsonb not null,              -- DryerGate (pacing.ts)
  checked_by  uuid not null references auth.users(id),
  checked_at  timestamptz not null
);
create index if not exists idx_dryer_gates_session on public.dryer_gates (session_id, shift_idx);

-- Ca đã kết thúc + dòng F05 / F13 chụp lúc chốt (nguồn in phiếu ở Bước 6)
create table if not exists public.dryer_shifts (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null references public.dryer_sessions(id),
  factory_id  uuid not null references public.factories(id),
  day_chuyen  text not null,
  shift_idx   integer not null,
  ca          text not null,
  ngay_sx     date not null,
  base        integer not null,
  to_box      integer not null,
  f05         jsonb not null,
  f13         jsonb not null,
  closed_by   uuid not null references auth.users(id),
  closed_at   timestamptz not null default now(),
  unique (session_id, shift_idx)
);
create index if not exists idx_dryer_shifts_day on public.dryer_shifts (factory_id, day_chuyen, ngay_sx);

-- Nhật ký thao tác, chỉ thêm. client_id chống ghi 2 lần khi mất mạng gửi lại.
create table if not exists public.dryer_events (
  id          bigint generated always as identity primary key,
  session_id  uuid not null references public.dryer_sessions(id),
  factory_id  uuid not null references public.factories(id),
  client_id   uuid not null,
  kind        text not null,
  detail      jsonb not null default '{}'::jsonb,
  version     integer not null,
  actor_id    uuid not null references auth.users(id),
  client_at   timestamptz not null,        -- giờ bấm, đã bù lệch theo giờ máy chủ
  server_at   timestamptz not null default now(),
  unique (session_id, client_id)
);

create or replace function public.dryer_events_immutable() returns trigger
language plpgsql set search_path = public as $$
begin
  raise exception 'Nhật ký lò sấy không sửa / xoá được.';
end $$;
drop trigger if exists trg_dryer_events_immutable on public.dryer_events;
create trigger trg_dryer_events_immutable before update or delete on public.dryer_events
  for each row execute function public.dryer_events_immutable();

-- 2. Nháp đang ở lò: "Gửi tất cả" / xoá nháp ở màn quét không được lấy mất kiện khỏi lò --------
alter table public.product_confirm_drafts
  add column if not exists dryer_session_id uuid references public.dryer_sessions(id);
create index if not exists idx_product_confirm_drafts_dryer
  on public.product_confirm_drafts (dryer_session_id) where dryer_session_id is not null;

create or replace function public.trg_confirm_draft_dryer_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if old.dryer_session_id is not null and coalesce(current_setting('dryer.in_commit', true), '') <> '1' then
    if tg_op = 'DELETE' then
      raise exception 'DRYER_DRAFT: Kiện % lô % đang ở lò sấy — gửi hoặc xoá tại màn Lò sấy.', old.kien, old.ma_lo;
    end if;
    if (new.so_banh, new.kien, new.ma_lo, new.loai_csr, new.loai_banh, new.ca, new.ngay_sx, new.dryer_session_id)
       is distinct from
       (old.so_banh, old.kien, old.ma_lo, old.loai_csr, old.loai_banh, old.ca, old.ngay_sx, old.dryer_session_id) then
      raise exception 'DRYER_DRAFT: Kiện % lô % đang ở lò sấy — sửa tại màn Lò sấy.', old.kien, old.ma_lo;
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists trg_product_confirm_drafts_dryer_guard on public.product_confirm_drafts;
create trigger trg_product_confirm_drafts_dryer_guard before update or delete on public.product_confirm_drafts
  for each row execute function public.trg_confirm_draft_dryer_guard();

-- 3. RLS: đọc theo nhà máy; ghi chỉ qua RPC (service_role). Cấu hình: settings.manage_config ghi thẳng ------
do $$
declare
  t text;
  cond text := '(factory_id = public.current_profile_factory_id() and coalesce(public.current_profile_role(), '''') <> ''customer'')';
begin
  foreach t in array array['dryer_line_configs', 'dryer_sessions', 'dryer_kiens', 'dryer_box_qc', 'dryer_gates', 'dryer_shifts', 'dryer_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('create policy %I on public.%I for select to authenticated using %s', t || '_select', t, cond);
  end loop;
  drop policy if exists dryer_line_configs_insert on public.dryer_line_configs;
  drop policy if exists dryer_line_configs_update on public.dryer_line_configs;
  execute format('create policy dryer_line_configs_insert on public.dryer_line_configs for insert to authenticated with check (%s and (public.current_profile_role() = ''admin'' or public.current_profile_has_permission(''settings.manage_config'')))', cond);
  execute format('create policy dryer_line_configs_update on public.dryer_line_configs for update to authenticated using (%1$s and (public.current_profile_role() = ''admin'' or public.current_profile_has_permission(''settings.manage_config''))) with check (%1$s)', cond);
end $$;

-- 4. RPC -------------------------------------------------------------------------------
create or replace function public.dryer_ts(p_ms numeric) returns timestamptz
language sql immutable as $$ select to_timestamp(p_ms / 1000.0) $$;

-- Mở phiên (engine startState / startEmptyState). Đang có phiên chạy ⇒ lỗi.
create or replace function public.dryer_open(
  p_factory_id uuid, p_day_chuyen text, p_actor uuid, p_state jsonb, p_ngay_sx date, p_client_id uuid, p_client_at timestamptz
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  if not exists (select 1 from profiles where id = p_actor and factory_id = p_factory_id and status = 'active') then
    raise exception 'Tài khoản không thuộc nhà máy này hoặc đã khoá.';
  end if;
  select e.session_id into v_id from dryer_events e
    where e.factory_id = p_factory_id and e.client_id = p_client_id and e.kind = 'start';
  if v_id is not null then return v_id; end if;   -- gửi lại
  begin
    insert into dryer_sessions (factory_id, day_chuyen, state, ngay_sx, opened_by)
      values (p_factory_id, p_day_chuyen, p_state, p_ngay_sx, p_actor) returning id into v_id;
  exception when unique_violation then
    raise exception 'Lò % đang chạy.', p_day_chuyen;
  end;
  insert into dryer_events (session_id, factory_id, client_id, kind, detail, version, actor_id, client_at)
    values (v_id, p_factory_id, p_client_id, 'start', p_state, 1, p_actor, p_client_at);
  return v_id;
end $$;

-- Ghi 1 thao tác. p = DryerCommit (src/lib/dryer/commit.ts). Sai version ⇒ lỗi DRYER_VERSION (app tải lại rồi tính lại).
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

  insert into dryer_kiens (id, session_id, factory_id, thu_tu, lo, kien, banh, ca, shift_idx, scan_shift_idx,
                           manual, part, cont, re_ca, gate_at, sent_at, sent_exit, first_box, last_box)
  select (k ->> 'id')::uuid, v_s.id, v_s.factory_id, (k ->> 'thuTu')::int, k ->> 'lo', k ->> 'kien', (k ->> 'banh')::int, k ->> 'ca',
         (k ->> 'shiftIdx')::int, (k ->> 'scanShiftIdx')::int,
         coalesce((k ->> 'manual')::boolean, false), coalesce((k ->> 'part')::boolean, false),
         coalesce((k ->> 'cont')::boolean, false), coalesce((k ->> 'reCa')::boolean, false),
         dryer_ts((k ->> 'gateAt')::numeric), dryer_ts((k ->> 'sentAt')::numeric), dryer_ts((k ->> 'sentExit')::numeric),
         (k ->> 'firstBox')::int, (k ->> 'lastBox')::int
  from jsonb_array_elements(p -> 'kiens') k
  on conflict (id) do update set
    thu_tu = excluded.thu_tu, banh = excluded.banh, ca = excluded.ca, shift_idx = excluded.shift_idx,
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

    if v_x ->> 'restId' is not null then   -- phần còn lại là nháp của ca sau
      insert into product_confirm_drafts
        select (jsonb_populate_record(v_draft, jsonb_build_object(
          'id', v_x ->> 'restId', 'so_banh', v_draft.so_banh - v_n, 'so_kg', (v_draft.so_banh - v_n) * v_draft.loai_banh,
          'ca', p #>> '{state,ca}', 'ngay_sx', p ->> 'ngaySx', 'is_new_lot', false))).*;
    end if;
    -- submit chép created_at của nháp sang quet_luc ⇒ đặt = giờ ra lò
    update product_confirm_drafts set so_banh = v_n, so_kg = v_n * loai_banh, ca = v_x ->> 'ca',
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
          'so_banh', v_tx.so_banh - v_keep, 'so_kg', v_tx.so_kg - v_kg, 'ca', v_x ->> 'ca', 'ngay_nhap', v_x ->> 'ngaySx'))).*;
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

  insert into dryer_box_qc (session_id, box, factory_id, cut_ok, cut_n, reweigh_kg, fe_ok, nonfe_ok, sus_ok, metal_n, updated_by)
  select v_s.id, (q ->> 'box')::int, v_s.factory_id, (q ->> 'cut')::boolean, (q ->> 'cutN')::int, (q ->> 'kg')::numeric,
         (q ->> 'fe')::boolean, (q ->> 'nonfe')::boolean, (q ->> 'sus')::boolean, (q ->> 'metN')::int, p_actor
  from jsonb_array_elements(p -> 'qc') q
  on conflict (session_id, box) do update set
    cut_ok = excluded.cut_ok, cut_n = excluded.cut_n, reweigh_kg = excluded.reweigh_kg, fe_ok = excluded.fe_ok,
    nonfe_ok = excluded.nonfe_ok, sus_ok = excluded.sus_ok, metal_n = excluded.metal_n,
    updated_by = excluded.updated_by, updated_at = now();

  insert into dryer_gates (session_id, factory_id, kien_id, shift_idx, data, checked_by, checked_at)
  select v_s.id, v_s.factory_id, (g ->> 'id')::uuid, (g ->> 'shiftIdx')::int, g - 'id', p_actor, dryer_ts((g ->> 'at')::numeric)
  from jsonb_array_elements(p -> 'gates') g;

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

revoke all on function public.dryer_open(uuid, text, uuid, jsonb, date, uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.dryer_commit(uuid, integer, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.dryer_open(uuid, text, uuid, jsonb, date, uuid, timestamptz) to service_role;
grant execute on function public.dryer_commit(uuid, integer, uuid, jsonb) to service_role;

commit;

-- Kiểm sau khi chạy (7 bảng, rowsecurity = true):
--   select tablename, rowsecurity from pg_tables where schemaname = 'public' and tablename like 'dryer_%' order by 1;
