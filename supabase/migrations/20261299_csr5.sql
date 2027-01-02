-- CSR5 (Mủ nước, bành 35 kg): thứ phẩm của CSRL, CSR3L. Chạy tay SAU 20261298, TRƯỚC khi deploy; chạy lại nhiều lần được.
-- 1) Thêm CSR5 vào Quy cách chủng loại của nhà máy có CSRL: bành 35 kg, kiện 36, lô 144.
-- 2) Kiện CSR5 dở dang không giữ chỗ của hồ (bành lấy từ nhiều hồ), như lô ngoại lệ.
begin;

insert into public.product_grade_types (factory_id, day_chuyen, loai_csr, loai_banh, max_per_kien, is_default, sort_order)
select distinct on (g.factory_id) g.factory_id, 'Mủ nước', left(g.loai_csr, 3) || '5', 35, 36, true,
       (select coalesce(max(x.sort_order), 0) + 1 from public.product_grade_types x where x.factory_id = g.factory_id)
  from public.product_grade_types g
 where g.loai_csr in ('CSRL', 'SVRL')
   and not exists (select 1 from public.product_grade_types x where x.factory_id = g.factory_id and x.loai_csr in ('CSR5', 'SVR5'))
 order by g.factory_id;

do $do$
declare
  v_def text := pg_get_functiondef('public.lot_prediction_ngans_used_kg(uuid,uuid[])'::regprocedure);
  v_old text := $q$l.loai_csr IS DISTINCT FROM 'Ngoại lệ'$q$;
begin
  if position('CSR5' in v_def) > 0 then return; end if;
  if position(v_old in v_def) = 0 then raise exception 'Chạy 20261298_ngoai_le.sql trước.'; end if;
  execute replace(v_def, v_old, $q$COALESCE(l.loai_csr, '') NOT IN ('Ngoại lệ', 'CSR5', 'SVR5')$q$);
end
$do$;

commit;
