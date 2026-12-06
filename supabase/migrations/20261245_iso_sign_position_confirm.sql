-- 2026-12-06 — Xác nhận "Cài đặt vị trí ký" theo TỪNG tài liệu ISO (không theo mẫu).
-- Mẫu vị trí (mau_vi_tri) chỉ nhớ & gợi ý cho lần sau; mỗi tài liệu mới (cha + từng phụ lục) vẫn phải
-- qua màn "Cài đặt vị trí ký" 1 lần trước khi "Ký & Gửi". Ghi kèm file gốc lúc xác nhận: thay file ⇒
-- dấu xác nhận tự hết hiệu lực (so với file_goc_url hiện tại).
-- Chạy tay trên Supabase SQL Editor TRƯỚC khi deploy code.

ALTER TABLE iso_documents
  ADD COLUMN IF NOT EXISTS vi_tri_ky_xac_nhan_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS vi_tri_ky_xac_nhan_boi UUID,
  ADD COLUMN IF NOT EXISTS vi_tri_ky_file_goc TEXT;

COMMENT ON COLUMN iso_documents.vi_tri_ky_xac_nhan_at IS
  'Lúc người soạn thảo/tạo xác nhận vị trí ký cho đúng tài liệu này (màn ky/mau-vi-tri).';
COMMENT ON COLUMN iso_documents.vi_tri_ky_file_goc IS
  'file_goc_url tại thời điểm xác nhận — khác file hiện tại ⇒ phải cài đặt lại.';

-- Tài liệu đang luân chuyển / đã ký: coi như đã xác nhận (không bắt cài đặt lại).
UPDATE iso_documents
SET vi_tri_ky_xac_nhan_at = COALESCE(ky_soan_thao_at, updated_at, now()),
    vi_tri_ky_file_goc = file_goc_url
WHERE vi_tri_ky_xac_nhan_at IS NULL
  AND trang_thai NOT IN ('draft', 'tra_ve');
