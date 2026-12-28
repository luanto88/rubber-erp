-- Lò sấy: sửa thông tin kiện ĐANG Ở LÒ (chưa gửi) ngay trên màn lò. Chạy SAU 20261284, chạy lại nhiều lần được.
--  dryer_edit_kien: sửa nháp (số bành, bọc, pallet, nắp, chỉ thị, thảm, ghi chú) rồi gọi dryer_commit ghi lại cách xếp thùng — trọn 1 giao dịch.
--  - Bọc / thảm là của CẢ LÔ: đổi thì mọi kiện của lô đổi theo. Lô đã có kiện gửi vào Thành phẩm ⇒ chỉ người quét kiện, Giám đốc / Phó giám đốc
--    nhà máy hoặc quản trị viên; không chạm ca đã phê duyệt, lô đã xuất, lô đã Thay bọc từng kiện.
--  - Pallet là của cả kiện: phần kiện đã gửi (chia 2 ca) mang pallet khác thì phải sửa ở phần đã gửi trước.
--  Số bành tối đa do server action kiểm (dryer-actions.ts).
--  Kiện ĐÃ gửi vẫn sửa bằng shift_update_lot_transaction_info (20261284).
begin;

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
    if v_role is distinct from 'admin' and v_d.created_by is distinct from p_actor and not product_is_plant_director(v_s.factory_id, p_actor) then
      raise exception 'Lô % đã có kiện gửi vào Thành phẩm — người quét kiện, Giám đốc / Phó giám đốc nhà máy hoặc quản trị viên mới đổi được bọc / thảm.', v_lot.ma_lo;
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
  update product_confirm_drafts d set so_banh = v_banh, so_kg = v_banh * d.loai_banh,
      chi_thi = nullif(btrim(coalesce(p_info ->> 'chiThi', '')), ''), ghi_chu_quet = nullif(btrim(coalesce(p_info ->> 'ghiChuQuet', '')), '')
    where d.id = v_d.id;

  -- Kiểm version, ghi cách xếp thùng + nhật ký; lỗi thì huỷ cả phần trên
  return dryer_commit(p_session_id, p_version, p_actor, p);
end $$;
revoke all on function public.dryer_edit_kien(uuid, integer, uuid, jsonb, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.dryer_edit_kien(uuid, integer, uuid, jsonb, uuid, jsonb) to service_role;

commit;
notify pgrst, 'reload schema';
