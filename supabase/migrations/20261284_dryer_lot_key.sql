-- Lò sấy: nhận lô bằng chủng loại + mã lô + năm; ca nào chốt phần ca đó; ban giám đốc nhà máy sửa kiện đã gửi.
-- Chạy SAU 20261283, chạy lại nhiều lần được.
--  1. dryer_kiens.lo_key, dryer_gates.lo_key = "chủng loại|mã lô có năm" (lotKey trong src/lib/dryer/pacing.ts). "12cs" của CSR10 và CSR20
--     là 2 lô khác nhau; mỗi lô KT thiết bị đúng 1 lần, không giới hạn 30 ngày.
--  2. dryer_commit: ghi lo_key; bỏ nhánh tự tạo nháp phần còn lại của kiện vắt 2 ca (ca sau quét lại tem).
--  3. product_is_plant_director + shift_update_lot_transaction_info: thêm Giám đốc / Phó giám đốc nhà máy.
-- Mọi CREATE OR REPLACE dryer_commit / shift_update_lot_transaction_info về sau chép từ file này.
begin;

alter table public.dryer_kiens add column if not exists lo_key text;
alter table public.dryer_gates add column if not exists lo_key text;
create index if not exists idx_dryer_gates_lo_key on public.dryer_gates (factory_id, lo_key);
create index if not exists idx_dryer_kiens_lo_key on public.dryer_kiens (session_id, lo_key);

-- Dữ liệu ghi trước file này (nếu có): kiện chưa gửi lấy từ nháp, kiện đã gửi lấy từ lô
update public.dryer_kiens k set lo_key = lower(trim(d.loai_csr) || '|' || trim(d.ma_lo))
  from public.product_confirm_drafts d where d.id = k.id and k.lo_key is null;
update public.dryer_kiens k set lo_key = lower(trim(l.loai_csr) || '|' || trim(l.ma_lo))
  from public.lot_transactions t join public.lots l on l.id = t.lot_id where t.id = k.transaction_id and k.lo_key is null;
update public.dryer_gates g set lo_key = k.lo_key, data = g.data || jsonb_build_object('key', k.lo_key)
  from public.dryer_kiens k where k.id = g.kien_id and g.lo_key is null and k.lo_key is not null;
update public.dryer_sessions s set state = jsonb_set(s.state, '{gated}', coalesce(
    (select jsonb_agg(distinct g.lo_key) from public.dryer_gates g where g.session_id = s.id and g.lo_key is not null), '[]'::jsonb))
  where s.trang_thai = 'dang_chay' and exists (select 1 from jsonb_array_elements_text(coalesce(s.state -> 'gated', '[]'::jsonb)) x where x not like '%|%');

-- Giám đốc / Phó giám đốc NHÀ MÁY (không gồm Tổng giám đốc): theo chức vụ chính quyền, trống thì chức vụ.
create or replace function public.product_is_plant_director(p_factory_id uuid, p_user_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from maintenance_staff s
    cross join lateral (select lower(normalize(btrim(coalesce(nullif(btrim(s.chuc_vu_chinh_quyen), ''), s.chuc_vu, '')), NFC)) v) c
    where s.factory_id = p_factory_id and s.profile_id = p_user_id and s.active
      and (c.v = 'giám đốc' or c.v like 'phó giám đốc%') and c.v not like '%tổng%')
$$;
revoke all on function public.product_is_plant_director(uuid, uuid) from public, anon, authenticated;
grant execute on function public.product_is_plant_director(uuid, uuid) to service_role;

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

  insert into dryer_kiens (id, session_id, factory_id, thu_tu, lo_key, lo, kien, banh, ca, shift_idx, scan_shift_idx,
                           manual, part, cont, re_ca, gate_at, sent_at, sent_exit, first_box, last_box)
  select (k ->> 'id')::uuid, v_s.id, v_s.factory_id, (k ->> 'thuTu')::int, k ->> 'key', k ->> 'lo', k ->> 'kien', (k ->> 'banh')::int, k ->> 'ca',
         (k ->> 'shiftIdx')::int, (k ->> 'scanShiftIdx')::int,
         coalesce((k ->> 'manual')::boolean, false), coalesce((k ->> 'part')::boolean, false),
         coalesce((k ->> 'cont')::boolean, false), coalesce((k ->> 'reCa')::boolean, false),
         dryer_ts((k ->> 'gateAt')::numeric), dryer_ts((k ->> 'sentAt')::numeric), dryer_ts((k ->> 'sentExit')::numeric),
         (k ->> 'firstBox')::int, (k ->> 'lastBox')::int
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

  insert into dryer_box_qc (session_id, box, factory_id, cut_ok, cut_n, reweigh_kg, reweigh_manual, fe_ok, nonfe_ok, sus_ok, metal_n, updated_by)
  select v_s.id, (q ->> 'box')::int, v_s.factory_id, (q ->> 'cut')::boolean, (q ->> 'cutN')::int, (q ->> 'kg')::numeric,
         coalesce((q ->> 'kgManual')::boolean, false),
         (q ->> 'fe')::boolean, (q ->> 'nonfe')::boolean, (q ->> 'sus')::boolean, (q ->> 'metN')::int, p_actor
  from jsonb_array_elements(p -> 'qc') q
  on conflict (session_id, box) do update set
    cut_ok = excluded.cut_ok, cut_n = excluded.cut_n, reweigh_kg = excluded.reweigh_kg, reweigh_manual = excluded.reweigh_manual, fe_ok = excluded.fe_ok,
    nonfe_ok = excluded.nonfe_ok, sus_ok = excluded.sus_ok, metal_n = excluded.metal_n,
    updated_by = excluded.updated_by, updated_at = now();

  insert into dryer_gates (session_id, factory_id, kien_id, shift_idx, lo_key, data, checked_by, checked_at)
  select v_s.id, v_s.factory_id, (g ->> 'id')::uuid, (g ->> 'shiftIdx')::int, g ->> 'key', g - 'id', p_actor, dryer_ts((g ->> 'at')::numeric)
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

revoke all on function public.dryer_commit(uuid, integer, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.dryer_commit(uuid, integer, uuid, jsonb) to service_role;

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

  if v_role is distinct from 'admin' then
    if not exists (select 1 from dryer_kiens k where k.transaction_id = v_tx.id)
       or (v_tx.created_by is distinct from p_actor_id and not product_is_plant_director(v_lot.factory_id, p_actor_id)) then
      raise exception 'Chỉ người quét kiện, Giám đốc / Phó giám đốc nhà máy hoặc quản trị viên sửa được kiện đã gửi.';
    end if;
    if product_shift_is_locked(v_lot.factory_id, v_tx.ngay_nhap, v_tx.ca) or product_shift_is_locked(v_lot.factory_id, v_tx.ngay_nhap, p_ca) then
      raise exception 'Ca đã được phê duyệt — chỉ quản trị viên sửa được.';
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

commit;
notify pgrst, 'reload schema';

-- Kiểm: phải ra 2 dòng lo_key, và danh sách Giám đốc / Phó giám đốc sửa được kiện
--   select table_name from information_schema.columns where table_schema = 'public' and column_name = 'lo_key';
--   select p.full_name from profiles p where product_is_plant_director(p.factory_id, p.id);
