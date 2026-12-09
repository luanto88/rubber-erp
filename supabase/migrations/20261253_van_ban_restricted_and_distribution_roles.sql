-- ============================================================================
-- Migration: Chuyển toàn bộ Văn bản sang chế độ Giới hạn & Mở rộng Phân phối eOffice
-- Ngày: 2026-12-09
--
-- Nội dung:
-- 1. Chuyển toàn bộ dòng `van_ban_documents` đang ở chế độ `cong_khai` sang `gioi_han`
--    và đặt DEFAULT của cột `che_do_xem` là `gioi_han` (vẫn giữ tùy chọn chọn lại
--    `cong_khai` khi tạo/sửa văn bản).
-- 2. Mở rộng bảng `van_ban_distribution_recipients` với mô hình phân phối chuẩn eOffice:
--    - `vai_tro`: 'xu_ly_chinh' | 'phoi_hop' | 'xem_de_biet'
--    - `han_xu_ly`: hạn xử lý tùy chọn (DATE)
--    - `last_reminded_at`, `remind_count`: theo dõi lịch sử nhắc nhở người chưa xem
--
-- Chạy an toàn nhiều lần (idempotent).
-- ============================================================================

BEGIN;

-- ── 1. Chuyển toàn bộ Văn bản sang chế độ Giới hạn ──────────────────────────
UPDATE public.van_ban_documents
SET che_do_xem = 'gioi_han'
WHERE che_do_xem IS DISTINCT FROM 'gioi_han';

ALTER TABLE public.van_ban_documents
  ALTER COLUMN che_do_xem SET DEFAULT 'gioi_han';

COMMENT ON COLUMN public.van_ban_documents.che_do_xem IS
  'gioi_han (mặc định) = chỉ người soạn thảo, người trong các bước ký, người phê duyệt, người được Phân phối và admin; cong_khai = người cùng phòng ban xem được.';

-- ── 2. Mở rộng bảng người nhận phân phối (Vai trò, Hạn xử lý, Nhắc nhở) ────
ALTER TABLE public.van_ban_distribution_recipients
  ADD COLUMN IF NOT EXISTS vai_tro TEXT NOT NULL DEFAULT 'xem_de_biet',
  ADD COLUMN IF NOT EXISTS han_xu_ly DATE,
  ADD COLUMN IF NOT EXISTS last_reminded_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS remind_count INTEGER NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'van_ban_dist_recipients_vai_tro_check'
  ) THEN
    ALTER TABLE public.van_ban_distribution_recipients
      ADD CONSTRAINT van_ban_dist_recipients_vai_tro_check
      CHECK (vai_tro IN ('xu_ly_chinh', 'phoi_hop', 'xem_de_biet'));
  END IF;
END $$;

COMMENT ON COLUMN public.van_ban_distribution_recipients.vai_tro IS
  'Vai trò phân phối chuẩn eOffice: xu_ly_chinh (Xử lý chính), phoi_hop (Phối hợp thực hiện), xem_de_biet (Xem để biết).';
COMMENT ON COLUMN public.van_ban_distribution_recipients.han_xu_ly IS
  'Hạn xử lý tùy chọn cho lượt phân phối.';
COMMENT ON COLUMN public.van_ban_distribution_recipients.last_reminded_at IS
  'Mốc thời gian gửi nhắc nhở gần nhất khi người nhận chưa xem.';
COMMENT ON COLUMN public.van_ban_distribution_recipients.remind_count IS
  'Số lần đã gửi nhắc nhở cho người nhận.';

CREATE INDEX IF NOT EXISTS idx_vb_dist_recipients_factory_role
  ON public.van_ban_distribution_recipients(factory_id, vai_tro);

CREATE INDEX IF NOT EXISTS idx_vb_dist_recipients_unviewed
  ON public.van_ban_distribution_recipients(factory_id, van_ban_document_id)
  WHERE first_viewed_at IS NULL;

COMMIT;

-- ── Kiểm chứng sau khi chạy ─────────────────────────────────────────────────
-- SELECT che_do_xem, count(*) FROM public.van_ban_documents GROUP BY 1;
--   → 100% 'gioi_han'
-- SELECT column_name, data_type, column_default
-- FROM information_schema.columns
-- WHERE table_name = 'van_ban_distribution_recipients'
--   AND column_name IN ('vai_tro', 'han_xu_ly', 'last_reminded_at', 'remind_count');
