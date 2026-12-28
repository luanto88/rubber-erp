-- Mẫu nóng quét tem ↔ lò sấy. Chạy SAU 20261286, chạy lại nhiều lần được. Chỉ THÊM cột: bản app đang chạy không bị ảnh hưởng.
-- Dữ liệu gốc của 1 mẫu quét tem = lo_key + kien + mau_so. Các cột thùng do máy chủ suy từ lò (src/lib/dryer/sample-server.ts).
-- Dòng nhập tay (gồm mọi dòng cũ): các cột này để trống.
begin;

alter table public.quick_measurement_rows
  add column if not exists lo_key           text,          -- "chủng loại|mã lô có năm" (lotKey), như dryer_kiens.lo_key
  add column if not exists kien             text,
  add column if not exists mau_so           smallint,      -- 1–14 trong lô
  add column if not exists do_luc           timestamptz,   -- lúc quét tem
  add column if not exists thung_nguon      text,          -- that | du_kien | tay
  add column if not exists thung_that       text,          -- số thùng app tính (dòng sửa tay vẫn có, để so)
  add column if not exists thung_ra         timestamptz,   -- giờ thùng ra lò; trống = chưa ra
  add column if not exists thung_chot       boolean not null default false,  -- ca đã kết thúc, không tính lại nữa
  add column if not exists dryer_session_id uuid references public.dryer_sessions(id) on delete set null,
  add column if not exists dryer_box        integer;       -- số thùng LIÊN TỤC của phiên lò (thùng #04 có thể có nhiều lần / ngày)

alter table public.quick_measurement_rows drop constraint if exists qm_rows_thung_nguon;
alter table public.quick_measurement_rows add constraint qm_rows_thung_nguon check (thung_nguon in ('that', 'du_kien', 'tay'));

-- Số mẫu phải thuộc đúng kiện: A 1–3, B 4–7, C 8–10, D 11–14 (khớp samplesOfKien trong sample-plan.ts)
alter table public.quick_measurement_rows drop constraint if exists qm_rows_mau_dung_kien;
alter table public.quick_measurement_rows add constraint qm_rows_mau_dung_kien check (
  (lo_key is null and kien is null and mau_so is null)
  or coalesce(lo_key is not null and (
    (kien = 'A' and mau_so between 1 and 3) or (kien = 'B' and mau_so between 4 and 7)
    or (kien = 'C' and mau_so between 8 and 10) or (kien = 'D' and mau_so between 11 and 14)), false)
);

create index if not exists idx_qm_rows_lo_key on public.quick_measurement_rows (factory_id, lo_key) where lo_key is not null;
create index if not exists idx_qm_rows_dryer_box on public.quick_measurement_rows (dryer_session_id, dryer_box) where dryer_session_id is not null;
create index if not exists idx_qm_rows_chua_chot on public.quick_measurement_rows (factory_id, do_luc) where lo_key is not null and not thung_chot;
create index if not exists idx_dryer_kiens_factory_lo_key on public.dryer_kiens (factory_id, lo_key);

commit;
notify pgrst, 'reload schema';

-- Kiểm sau khi chạy (phải ra 10):
--   select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'quick_measurement_rows'
--     and column_name in ('lo_key','kien','mau_so','do_luc','thung_nguon','thung_that','thung_ra','thung_chot','dryer_session_id','dryer_box');
