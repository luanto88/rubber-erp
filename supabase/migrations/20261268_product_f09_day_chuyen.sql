-- 2026-12-12 — Phiếu thành phẩm F09 tách 2 phiếu riêng theo dây chuyền (Mủ tạp / Mủ nước). F11, F12 giữ chung.
-- Chạy tay trên Supabase SQL Editor TRƯỚC khi deploy. Idempotent.
--
-- product_shift_report_snapshots.day_chuyen:
--   NULL      = bản F09 GỘP (lưu trước khi tách — vẫn là bản hiện hành của ngày đó, bất biến) hoặc F11 / F12 / F11_F12.
--   'Mủ tạp' | 'Mủ nước' = bản F09 của đúng dây chuyền đó.
-- Bản hiện hành tính theo (loai, day_chuyen) + bộ khoá ca (lock_ids) như cũ — xem report-snapshots-core.ts.

alter table public.product_shift_report_snapshots
  add column if not exists day_chuyen text null;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'product_shift_report_snapshots_day_chuyen_check'
  ) then
    alter table public.product_shift_report_snapshots
      add constraint product_shift_report_snapshots_day_chuyen_check
      check (
        day_chuyen is null
        or (loai = 'F09' and day_chuyen in ('Mủ tạp', 'Mủ nước'))
      );
  end if;
end $$;

comment on column public.product_shift_report_snapshots.day_chuyen is
  'F09 tách dây chuyền (2026-12-12): Mủ tạp | Mủ nước. NULL = F09 gộp cũ hoặc F11 / F12 / F11_F12.';

create index if not exists idx_product_shift_report_snapshots_day_line
  on public.product_shift_report_snapshots (factory_id, ngay_sx, loai, day_chuyen);
