-- Lò sấy: huỷ ca bật nhầm + trực ca sửa thông tin kiện đã gửi. Chạy SAU 20261282, chạy lại nhiều lần được.
--  1. dryer_cancel: tắt phiên lò khi ca chưa có thùng nào ra lò; kiện đã quét trở lại "chưa vào lò", không mất nháp.
--  2. shift_update_lot_transaction_info: sửa ca / bọc / pallet / chỉ thị / thảm / ghi chú / nắp của kiện đã gửi. Người quét kiện sửa
--     được khi ca chưa phê duyệt; số bành, ngăn, ngày vẫn khoá.
begin;

create or replace function public.dryer_cancel(
  p_session_id uuid, p_version integer, p_actor uuid, p_client_id uuid, p_client_at timestamptz
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_s     dryer_sessions;
  v_shift integer;
begin
  select * into v_s from dryer_sessions where id = p_session_id for update;
  if not found then raise exception 'Không tìm thấy phiên lò sấy.'; end if;
  if not exists (select 1 from profiles where id = p_actor and factory_id = v_s.factory_id and status = 'active') then
    raise exception 'Tài khoản không thuộc nhà máy này hoặc đã khoá.';
  end if;
  if exists (select 1 from dryer_events where session_id = v_s.id and client_id = p_client_id) then return; end if;  -- gửi lại
  if v_s.trang_thai <> 'dang_chay' then raise exception 'Phiên lò đã tắt.'; end if;
  if v_s.version <> p_version then
    raise exception 'DRYER_VERSION: Lò vừa được người khác cập nhật (bản %).', v_s.version;
  end if;
  v_shift := (v_s.state ->> 'shiftIdx')::int;
  if exists (select 1 from dryer_kiens where session_id = v_s.id and shift_idx = v_shift and sent_at is not null) then
    raise exception 'Ca này đã có kiện gửi vào Thành phẩm — dùng Kết thúc ca.';
  end if;

  perform set_config('dryer.in_commit', '1', true);
  update product_confirm_drafts set dryer_session_id = null where dryer_session_id = v_s.id;
  delete from dryer_kiens where session_id = v_s.id and sent_at is null;
  update dryer_sessions set trang_thai = 'da_dong', version = version + 1, closed_by = p_actor, closed_at = now(), updated_at = now()
    where id = v_s.id;
  insert into dryer_events (session_id, factory_id, client_id, kind, version, actor_id, client_at)
    values (v_s.id, v_s.factory_id, p_client_id, 'cancel', v_s.version + 1, p_actor, p_client_at);
  perform set_config('dryer.in_commit', '', true);
end $$;
revoke all on function public.dryer_cancel(uuid, integer, uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.dryer_cancel(uuid, integer, uuid, uuid, timestamptz) to service_role;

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
    if v_tx.created_by is distinct from p_actor_id or not exists (select 1 from dryer_kiens k where k.transaction_id = v_tx.id) then
      raise exception 'Chỉ người quét kiện hoặc quản trị viên sửa được kiện đã gửi.';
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
  values (v_lot.factory_id, v_lot.id, v_tx.id, 'sua_giao_dich', p_actor_id, coalesce(nullif(btrim(p_ly_do), ''), 'Trực ca sửa thông tin kiện'),
    jsonb_build_object('ca', v_tx.ca, 'boc', v_old_boc, 'pallet', to_jsonb(v_tx.pallet), 'chi_thi', v_tx.chi_thi, 'tham', v_lot.tham,
                       'ghi_chu_quet', v_tx.ghi_chu_quet, 'nap', v_tx.nap),
    jsonb_build_object('ca', p_ca, 'boc', coalesce(v_boc, v_old_boc), 'pallet', to_jsonb(v_pallet), 'chi_thi', v_chi_thi,
                       'tham', coalesce(v_tham, v_lot.tham), 'ghi_chu_quet', v_note, 'nap', v_nap, 'boc_lan_ca_lo', v_boc_chg and v_uniform));
end $$;
revoke all on function public.shift_update_lot_transaction_info(uuid, uuid, text, text, text[], text, text, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.shift_update_lot_transaction_info(uuid, uuid, text, text, text[], text, text, text, jsonb, text) to service_role;

commit;
notify pgrst, 'reload schema';

-- Kiểm: phải ra 2 dòng
--   select proname from pg_proc where proname in ('dryer_cancel', 'shift_update_lot_transaction_info');
