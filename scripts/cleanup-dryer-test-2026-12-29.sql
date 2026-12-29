-- Dọn số liệu lò sấy chạy thử ngày 29/12/2026. CHẠY TAY 1 LẦN trong Supabase SQL Editor, lúc lò Mủ tạp đang tắt.
-- Trọn trong 1 giao dịch: gặp bất kỳ lỗi nào thì không xoá gì cả. Bản sao lưu: ../rubber-erp-backups/dryer-test-2026-12-29-*.json
-- Xoá: 14 kiện (466 bành) của 5 lô 2410, 2411, 2412, 2413, 2415cs/26 + 5 lần chạy lò (kiện, F05 / F13 đã chốt, KT thiết bị, nhật ký).
-- 5 lô trở về "Dự kiến", 2 ngăn về "Chờ sản xuất".
begin;

do $$
declare
  v_fid   constant uuid := '0268ab41-a564-4538-acf1-6297ac372f57';
  v_admin constant uuid := '21d59cc2-787b-4a8c-b3e8-f1a144dc86de';
  v_ses   constant uuid[] := array[
    '3eb017c8-3cef-4af0-bf68-1bcccb3ffa76', 'd191f2af-5cd6-4e24-b518-a01c9481ff94', 'ae37b160-3f8c-46dd-a8a2-040262c4b379',
    'ce29f590-5fa3-46ec-b588-dd1eeec0087f', 'cdbf2470-2637-49d1-a266-635a01a431cc']::uuid[];
  v_tx    constant uuid[] := array[
    '253a8119-2626-4f76-be64-1cbf24ecc819', '2c0f1dc0-3ff3-4ee4-b690-3deac4a06093', '622ddbb7-a2a6-4e0a-bcfa-92ae939e4d36',
    '66a339c1-f67e-40ee-9995-e63cce8edc90', '788dcfb5-91c7-4348-899b-314ce4b1295d', '7a4982b4-3029-4abc-9a19-8c5d3b73f3b0',
    '8f99edc9-081c-426c-8457-10be1eb44e8f', 'a13928e5-1b8a-45c8-b7e0-91a6fb85add3', 'a3f1d705-07bd-4f61-8fac-483344f5dc22',
    'afd17e73-0b37-48bb-929f-62524eacb196', 'b981e1fe-3744-44e5-95f5-c1e428cef7db', 'bf5f8962-1b8e-40c0-9b9c-f3ce421b523e',
    'd8e1bc4b-d002-4498-b6fc-99038d227baf', 'e8f4beee-bcab-4b88-8f8a-24aab862bcd8']::uuid[];
  v_lots  uuid[];
  v_ngans uuid[];
  v_n     integer;
  v_id    uuid;
begin
  -- Chặn người khác bấm Chạy lò / gửi kiện trong lúc dọn
  lock table public.dryer_sessions, public.lot_transactions in share row exclusive mode;

  -- 1. Kiểm trước ---------------------------------------------------------------
  select count(*) into v_n from dryer_sessions where id = any (v_ses) and factory_id = v_fid and trang_thai = 'da_dong';
  if v_n <> 5 then raise exception 'DỪNG: tìm thấy %/5 lần chạy thử (đã dọn rồi, hoặc dữ liệu đã đổi).', v_n; end if;
  if exists (select 1 from dryer_sessions where factory_id = v_fid and trang_thai = 'dang_chay') then
    raise exception 'DỪNG: lò đang chạy. Tắt lò rồi chạy lại.';
  end if;
  if exists (select 1 from product_confirm_drafts where dryer_session_id = any (v_ses)) then
    raise exception 'DỪNG: còn kiện đang gắn với lần chạy thử.';
  end if;

  select count(*), array_agg(distinct lot_id), array_agg(distinct ngan_id) filter (where ngan_id is not null)
    into v_n, v_lots, v_ngans from lot_transactions where id = any (v_tx) and ngay_nhap = '2026-12-29';
  if v_n <> 14 then raise exception 'DỪNG: tìm thấy %/14 kiện chạy thử.', v_n; end if;
  select count(*) into v_n from lots where id = any (v_lots) and factory_id = v_fid
    and ma_lo in ('2410cs/26', '2411cs/26', '2412cs/26', '2413cs/26', '2415cs/26');
  if v_n <> 5 or cardinality(v_lots) <> 5 then raise exception 'DỪNG: các kiện không thuộc đúng 5 lô chạy thử.'; end if;
  if exists (select 1 from lot_transactions where lot_id = any (v_lots) and id <> all (v_tx)) then
    raise exception 'DỪNG: 5 lô này đã có thêm kiện khác (có thể là sản xuất thật).';
  end if;
  if exists (select 1 from qc_results where lot_id = any (v_lots)) then raise exception 'DỪNG: có lô đã kiểm nghiệm.'; end if;
  if exists (select 1 from warehouse_lot_placements where lot_id = any (v_lots)) then raise exception 'DỪNG: có lô đã xếp kho.'; end if;
  if exists (select 1 from export_orders e, jsonb_array_elements(coalesce(e.assignments::jsonb, '[]'::jsonb)) a
             where e.factory_id = v_fid and a ->> 'lot_id' = any (v_lots::text[])) then
    raise exception 'DỪNG: có lô đã nằm trong đơn xuất.';
  end if;

  -- 2. Thành phẩm: xoá từng kiện bằng hàm có sẵn (hết kiện thì xoá lô, trả dự đoán về "Dự kiến") -----
  foreach v_id in array v_tx loop
    perform delete_lot_transaction(v_id, v_admin);
  end loop;
  foreach v_id in array coalesce(v_ngans, '{}') loop
    perform sync_ngan_production_status(v_id);
  end loop;

  -- 3. Lò sấy -------------------------------------------------------------------
  delete from dryer_gates  where session_id = any (v_ses);
  delete from dryer_box_qc where session_id = any (v_ses);
  delete from dryer_shifts where session_id = any (v_ses);
  delete from dryer_kiens  where session_id = any (v_ses);
  execute 'alter table public.dryer_events disable trigger trg_dryer_events_immutable';
  delete from dryer_events where session_id = any (v_ses);
  execute 'alter table public.dryer_events enable trigger trg_dryer_events_immutable';
  delete from dryer_sessions where id = any (v_ses);

  -- 4. Kiểm sau -----------------------------------------------------------------
  if exists (select 1 from lots where id = any (v_lots)) then raise exception 'DỪNG: còn lô chưa xoá được.'; end if;
  if exists (select 1 from lot_prediction_lots where real_lot_id = any (v_lots)) then raise exception 'DỪNG: dự đoán còn trỏ tới lô đã xoá.'; end if;
end $$;

commit;

-- Kết quả phải là: so_lan_chay = 0, khoa_nhat_ky = O (khoá đã bật lại)
select (select count(*) from public.dryer_sessions) as so_lan_chay,
       (select tgenabled from pg_trigger where tgname = 'trg_dryer_events_immutable') as khoa_nhat_ky;
