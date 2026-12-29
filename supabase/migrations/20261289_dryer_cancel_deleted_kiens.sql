-- Lò sấy: huỷ ca khi mọi kiện đã gửi của ca đều đã bị xoá ở Thành phẩm. Chạy SAU 20261287, chạy lại nhiều lần được.
-- Khác bản 20261283 đúng 1 điều kiện: kiện đã gửi mà giao dịch không còn (transaction_id null) không chặn huỷ ca.
-- Ca đã có thùng ra lò thì chỉ quản trị viên / Giám đốc / Phó giám đốc nhà máy huỷ được (kiểm ở máy chủ, canCancelShift).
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
  if exists (select 1 from dryer_kiens where session_id = v_s.id and shift_idx = v_shift and sent_at is not null and transaction_id is not null) then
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

commit;
