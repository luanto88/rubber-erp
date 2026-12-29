-- Phiếu F07 "Sổ theo dõi cân ép bao gói" của 2 lò sấy: cho phép lưu bản cứng + phiếu hệ thống ISO.
-- Chạy tay trong Supabase SQL Editor, SAU 20261291. Chạy lại an toàn. Không đụng dữ liệu đang có.
-- Số liệu cân ép nằm trong dryer_gates.data ("ep") nên không cần thêm cột.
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
  'latex_f04', 'dryer_f05', 'dryer_f13', 'dryer_f06', 'dryer_f13_mn', 'dryer_f07', 'dryer_f07_mn'
));
alter table public.iso_generated_records add constraint iso_generated_records_loai_check check (loai in (
  'F01', 'F02', 'F04', 'F05', 'F06', 'F07', 'F09', 'F11', 'F12', 'F13', 'F14'
));
-- Gợi ý số lô bọc / thảm đọc các lần kiểm gần nhất của nhà máy
create index if not exists idx_dryer_gates_factory_time on public.dryer_gates (factory_id, checked_at desc);
commit;
notify pgrst, 'reload schema';

-- Kiểm sau khi chạy (phải ra 2):
-- select count(*) from pg_constraint where conname in ('approval_snapshots_loai_check', 'iso_generated_records_loai_check')
--   and pg_get_constraintdef(oid) ~ '07';
