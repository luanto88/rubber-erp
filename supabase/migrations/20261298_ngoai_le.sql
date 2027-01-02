-- Mủ ngoại lệ (NL): lô 01NLT/27, 01mNLT/27 (Mủ tạp), 01NLN/27 (Mủ nước). Chạy tay, chạy lại nhiều lần được. Chạy TRƯỚC khi deploy.
-- 1) Đợt dự kiến lô ngoại lệ không gắn ngăn / hồ nào.
-- 2) lot_prediction_ngans_used_kg: kiện ngoại lệ dở dang KHÔNG giữ chỗ của ngăn (bành lấy từ nhiều ngăn).
-- 3) submit_confirm_draft_batch nhận hậu tố có chữ hoa. Vá tại chỗ trên bản đang chạy; các bản CREATE OR REPLACE sau này chép từ
--    20261296_tham_theo_kien.sql phải sửa mẫu mã lô thành [A-Za-z]* như dưới đây.
begin;

alter table public.lot_prediction_batches alter column ngan_id drop not null;

do $do$
declare
  v_oid oid;
  v_def text;
begin
  select p.oid into v_oid from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'submit_confirm_draft_batch';
  if v_oid is null then raise exception 'Thiếu submit_confirm_draft_batch: chạy 20261296 trước.'; end if;
  v_def := pg_get_functiondef(v_oid);
  if position('([A-Za-z]*)/' in v_def) > 0 then return; end if;
  if position('([a-z]*)/' in v_def) = 0 then raise exception 'Không thấy mẫu mã lô trong submit_confirm_draft_batch.'; end if;
  execute replace(v_def, '([a-z]*)/', '([A-Za-z]*)/');
end
$do$;

do $do$
declare
  v_def text := pg_get_functiondef('public.lot_prediction_ngans_used_kg(uuid,uuid[])'::regprocedure);
  v_old text := $q$l.factory_id = p_factory_id AND l.trang_thai = 'Dở dang'$q$;
begin
  if position('Ngoại lệ' in v_def) > 0 then return; end if;
  if position(v_old in v_def) = 0 then raise exception 'Không thấy chỗ tính giữ chỗ trong lot_prediction_ngans_used_kg.'; end if;
  execute replace(v_def, v_old, v_old || $q$ AND l.loai_csr IS DISTINCT FROM 'Ngoại lệ'$q$);
end
$do$;

commit;
