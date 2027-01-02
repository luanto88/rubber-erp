-- Lò sấy: giao ca 2 bước (giao lò ngay, nhập kiện cuối + số bành sau). CHẠY TAY sau 20261292.
-- Chỉ thêm các phần không bắt buộc vào gói ghi của dryer_commit ⇒ bản app cũ đang chạy vẫn dùng được như trước. Không sửa dữ liệu.
-- Bản 01/01 (lần 3): sửa được số bành kiện đã gửi khi ca nhập số thật (gói `fixes`).
-- Chạy lại được nhiều lần. Cuối file: trả các kiện bị kẹt ở phiên lò đã tắt về danh sách chưa vào lò.
-- Mọi lần CREATE OR REPLACE dryer_commit về sau chép từ file NÀY.
begin;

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
  v_l       lots;
  v_gone    boolean;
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

  -- Nhập số cuối ca: kiện thật nhiều bành hơn số đã quét
  for v_x in select value from jsonb_array_elements(coalesce(p -> 'raises', '[]'::jsonb)) loop
    update product_confirm_drafts d set so_banh = (v_x ->> 'banh')::int, so_kg = public.product_banh_weight_kg((v_x ->> 'banh')::int, d.loai_banh)
      where d.id = (v_x ->> 'id')::uuid and d.dryer_session_id = v_s.id;
    if not found then raise exception 'Nháp của kiện cần sửa số bành không còn.'; end if;
  end loop;
  -- Kiện dở: phần còn lại thành nháp mới của ca sau (trước khi nháp gốc được gửi), không phải quét lại tem
  for v_x in select value from jsonb_array_elements(coalesce(p -> 'rests', '[]'::jsonb)) loop
    select * into v_draft from product_confirm_drafts where id = (v_x ->> 'from')::uuid and dryer_session_id = v_s.id;
    if not found then raise exception 'Nháp của kiện dở không còn.'; end if;
    insert into product_confirm_drafts
      select (jsonb_populate_record(v_draft, jsonb_build_object('id', v_x ->> 'id', 'so_banh', (v_x ->> 'banh')::int,
        'so_kg', public.product_banh_weight_kg((v_x ->> 'banh')::int, v_draft.loai_banh), 'ca', v_x ->> 'ca', 'ngay_sx', v_x ->> 'ngaySx',
        'created_by', coalesce(p ->> 'owner', v_draft.created_by::text), 'nap', null))).*;
  end loop;
  -- Kiện quét dư: chuyển nguyên sang ca sau, đứng tên trực ca sau
  for v_x in select value from jsonb_array_elements(coalesce(p -> 'hands', '[]'::jsonb)) loop
    update product_confirm_drafts set ca = v_x ->> 'ca', ngay_sx = (v_x ->> 'ngaySx')::date, created_by = coalesce((p ->> 'owner')::uuid, created_by)
      where id = (v_x ->> 'id')::uuid and dryer_session_id = v_s.id;
    if not found then raise exception 'Nháp của kiện chuyển ca không còn.'; end if;
  end loop;
  -- Tắt lò: kiện quét dư trở về danh sách chưa vào lò
  for v_x in select value from jsonb_array_elements(coalesce(p -> 'free', '[]'::jsonb)) loop
    delete from dryer_kiens where id = (v_x #>> '{}')::uuid and session_id = v_s.id and sent_at is null;
    update product_confirm_drafts set dryer_session_id = null where id = (v_x #>> '{}')::uuid and dryer_session_id = v_s.id;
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
    thu_tu = excluded.thu_tu, manual = excluded.manual, banh = excluded.banh, ca = excluded.ca, shift_idx = excluded.shift_idx, scan_shift_idx = excluded.scan_shift_idx,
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

  -- Kiện ĐÃ gửi mà ca nhập số bành thật khác: sửa giao dịch. 0 = app đếm dư thùng nên gửi nhầm ⇒ rút khỏi Thành phẩm, trả lại nháp
  for v_x in select value from jsonb_array_elements(coalesce(p -> 'fixes', '[]'::jsonb)) loop
    select t.* into v_tx from lot_transactions t join dryer_kiens k on k.transaction_id = t.id
      where k.id = (v_x ->> 'id')::uuid and k.session_id = v_s.id for update of t;
    if not found then raise exception 'Giao dịch của kiện cần sửa số bành không còn.'; end if;
    select l.* into v_l from lots l where l.id = v_tx.lot_id for update;
    select k.kien into v_kien from dryer_kiens k where k.id = (v_x ->> 'id')::uuid;
    if v_role is distinct from 'admin' and product_shift_is_locked(v_s.factory_id, v_tx.ngay_nhap, v_tx.ca) then
      raise exception 'Ca % đã được phê duyệt — chỉ quản trị viên sửa được số bành.', v_tx.ca;
    end if;
    if v_l.trang_thai = 'Xuất hàng' then raise exception 'Lô % đã xuất hàng, không sửa được số bành.', v_l.ma_lo; end if;
    if (to_jsonb(v_tx) ->> ('kien_' || lower(v_kien)))::numeric <> v_tx.so_banh then
      raise exception 'Giao dịch gồm nhiều kiện, không sửa số bành ở lò được.';
    end if;
    v_n := (v_x ->> 'banh')::int;
    if v_n > 0 then
      v_keep := product_grade_lo_tron(v_s.factory_id, v_l.loai_csr, v_l.loai_banh) / 4;
      if v_n > v_keep then raise exception 'Kiện % lô % chỉ nhận tối đa % bành.', v_kien, v_l.ma_lo, v_keep; end if;
      execute format('update lot_transactions set %I = $1, so_banh = $1, so_kg = $2 where id = $3', 'kien_' || lower(v_kien))
        using v_n, public.product_banh_weight_kg(v_n, v_l.loai_banh), v_tx.id;
      v_lots := v_lots || v_tx.lot_id;
    else
      delete from dryer_kiens where id = (v_x ->> 'id')::uuid and session_id = v_s.id;
      select d.lot_deleted into v_gone from delete_lot_transaction(v_tx.id, p_actor) d;
      insert into product_confirm_drafts (id, factory_id, created_by, ma_lo, kien, is_new_lot, ngan_id, loai_csr, loai_banh, day_chuyen, so_banh, so_kg,
                                          max_per_kien, ngay_sx, ca, boc, pallet, chi_thi, tham, ghi_chu, nap, ghi_chu_quet)
        values ((v_x ->> 'id')::uuid, v_s.factory_id, coalesce(v_tx.created_by, p_actor), v_l.ma_lo, v_kien, v_gone, v_tx.ngan_id, v_l.loai_csr, v_l.loai_banh,
                v_s.day_chuyen, v_tx.so_banh, v_tx.so_kg, product_grade_lo_tron(v_s.factory_id, v_l.loai_csr, v_l.loai_banh) / 4,
                v_tx.ngay_nhap, v_tx.ca, coalesce(v_tx.boc, v_l.boc, ''), coalesce(v_tx.pallet, v_l.pallet, '{}'), v_tx.chi_thi, v_l.tham, v_l.ghi_chu,
                nullif(v_tx.nap ->> lower(v_kien), ''), v_tx.ghi_chu_quet);
    end if;
    if v_tx.ngan_id is not null then perform sync_ngan_production_status(v_tx.ngan_id); end if;
  end loop;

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

  -- Tắt lò: không để kiện chưa gửi nào kẹt lại ở phiên đã tắt
  if (p ->> 'close')::boolean then
    update product_confirm_drafts set dryer_session_id = null where dryer_session_id = v_s.id;
    delete from dryer_kiens where session_id = v_s.id and sent_at is null;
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

-- Kiện đang kẹt ở phiên lò đã tắt: giữ nguyên nháp, chỉ gỡ khỏi lò
select set_config('dryer.in_commit', '1', true);
delete from dryer_kiens k using dryer_sessions s where s.id = k.session_id and s.trang_thai = 'da_dong' and k.sent_at is null;
update product_confirm_drafts d set dryer_session_id = null from dryer_sessions s where s.id = d.dryer_session_id and s.trang_thai = 'da_dong';
select set_config('dryer.in_commit', '', true);

commit;
