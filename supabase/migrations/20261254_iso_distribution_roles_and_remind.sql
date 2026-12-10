-- ============================================================================
-- Migration: Mở rộng Phân phối ISO chuẩn eOffice (Vai trò, Hạn xử lý, Nhắc nhở)
--            & Hỗ trợ chia sẻ/phân phối Phiếu hệ thống (iso_generated_records)
-- Ngày: 2026-12-10
--
-- Nội dung:
-- 1. Mở rộng bảng `iso_distribution_recipients`:
--    - `iso_generated_record_id`: liên kết tới phiếu hệ thống (`item_type = 'system'`)
--    - `vai_tro`: 'xu_ly_chinh' | 'phoi_hop' | 'xem_de_biet' (mặc định 'xem_de_biet')
--    - `han_xu_ly`: hạn xử lý tùy chọn (DATE)
--    - `last_reminded_at`, `remind_count`: theo dõi lịch sử nhắc nhở chưa xem
-- 2. Mở rộng policy SELECT của `iso_generated_records` đúng bản chất hồ sơ ISO
--    công khai của nhà máy/phòng ban (+ phiếu được phân phối cho người dùng).
--
-- Chạy an toàn nhiều lần (idempotent).
-- ============================================================================

BEGIN;

-- ── 1. Mở rộng bảng iso_distribution_recipients ──────────────────────────────
ALTER TABLE public.iso_distribution_recipients
  ADD COLUMN IF NOT EXISTS iso_generated_record_id UUID REFERENCES public.iso_generated_records(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS vai_tro TEXT NOT NULL DEFAULT 'xem_de_biet',
  ADD COLUMN IF NOT EXISTS han_xu_ly DATE,
  ADD COLUMN IF NOT EXISTS last_reminded_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS remind_count INTEGER NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'iso_dist_recipients_vai_tro_check'
  ) THEN
    ALTER TABLE public.iso_distribution_recipients
      ADD CONSTRAINT iso_dist_recipients_vai_tro_check
      CHECK (vai_tro IN ('xu_ly_chinh', 'phoi_hop', 'xem_de_biet'));
  END IF;
END $$;

COMMENT ON COLUMN public.iso_distribution_recipients.iso_generated_record_id IS
  'ID phiếu hệ thống (iso_generated_records) khi item_type = ''system''.';
COMMENT ON COLUMN public.iso_distribution_recipients.vai_tro IS
  'Vai trò phân phối chuẩn eOffice: xu_ly_chinh (Xử lý chính), phoi_hop (Phối hợp thực hiện), xem_de_biet (Xem để biết).';
COMMENT ON COLUMN public.iso_distribution_recipients.han_xu_ly IS
  'Hạn xử lý tùy chọn cho lượt phân phối.';
COMMENT ON COLUMN public.iso_distribution_recipients.last_reminded_at IS
  'Mốc thời gian gửi nhắc nhở gần nhất khi người nhận chưa xem.';
COMMENT ON COLUMN public.iso_distribution_recipients.remind_count IS
  'Số lần đã gửi nhắc nhở cho người nhận.';

CREATE INDEX IF NOT EXISTS idx_iso_distrib_recipients_factory_system
  ON public.iso_distribution_recipients(factory_id, iso_generated_record_id)
  WHERE iso_generated_record_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_iso_distrib_recipients_factory_role
  ON public.iso_distribution_recipients(factory_id, vai_tro);

CREATE INDEX IF NOT EXISTS idx_iso_distrib_recipients_unviewed
  ON public.iso_distribution_recipients(factory_id, item_type)
  WHERE first_viewed_at IS NULL;

-- ── 2. Cập nhật RLS SELECT cho iso_generated_records ─────────────────────────
-- Phiếu hệ thống là hồ sơ ISO công khai theo nhà máy / phòng ban:
-- - Admin / iso.forms.view_all / iso.view_library: xem toàn nhà máy
-- - Trưởng/Phó phòng & Nhân viên: xem toàn bộ phiếu thuộc phòng ban mình
-- - Mọi user: xem phiếu mình lập, có trong luồng ký, hoặc được phân phối tới mình
DROP POLICY IF EXISTS iso_generated_records_select ON public.iso_generated_records;
CREATE POLICY iso_generated_records_select ON public.iso_generated_records
  FOR SELECT TO authenticated
  USING (
    factory_id = public.current_profile_factory_id()
    AND (
      public.current_profile_role() = 'admin'
      OR public.current_profile_has_permission('iso.forms.view_all')
      OR public.current_profile_has_permission('iso.view_library')
      OR (phong_ban IS NOT NULL AND phong_ban = public.van_ban_user_dept_code(auth.uid()))
      OR nguoi_lap_id = auth.uid()
      OR auth.uid() = ANY (nguoi_ky_ids)
      OR EXISTS (
        SELECT 1
        FROM public.iso_distribution_recipients r
        WHERE r.iso_generated_record_id = iso_generated_records.id
          AND r.recipient_user_id = auth.uid()
      )
    )
  );

COMMIT;
