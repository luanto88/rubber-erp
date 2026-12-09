-- 2026-12-08 — Công suất dây chuyền (tấn/giờ) trên phiếu Thông số kỹ thuật (Kiểm soát quá trình).
-- Dùng để tính giờ cán dự kiến từng mương của Hồ hỗn hợp Mủ nước (bản mới nhất theo dây chuyền + CSR).
-- Chạy tay trên Supabase SQL Editor TRƯỚC khi deploy. Idempotent.

ALTER TABLE process_params
  ADD COLUMN IF NOT EXISTS cong_suat_tan_gio NUMERIC(6,2) NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'process_params_cong_suat_positive'
  ) THEN
    ALTER TABLE process_params
      ADD CONSTRAINT process_params_cong_suat_positive
      CHECK (cong_suat_tan_gio IS NULL OR cong_suat_tan_gio > 0);
  END IF;
END $$;

COMMENT ON COLUMN process_params.cong_suat_tan_gio IS
  'Công suất dây chuyền (tấn/giờ). Hồ Mủ nước chụp bản mới nhất theo (day_chuyen, loai_csr) để tính giờ cán mương.';
