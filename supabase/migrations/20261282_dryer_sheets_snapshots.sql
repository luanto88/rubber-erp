-- Phiếu lò sấy F05 / F13: cho phép lưu bản cứng (approval_snapshots) + Phiếu hệ thống ISO (iso_generated_records).
-- Chạy tay SAU 20261281, TRƯỚC khi deploy. Chạy lại nhiều lần được. Chỉ nới danh sách loại, không đụng dữ liệu.
begin;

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
  'latex_f04', 'dryer_f05', 'dryer_f13'
));

alter table public.iso_generated_records add constraint iso_generated_records_loai_check check (loai in (
  'F01', 'F02', 'F04', 'F05', 'F09', 'F11', 'F12', 'F13', 'F14'
));

commit;
