-- GĐ4 ký số (2026-12-06): F11 / F12 ký 2 bước Người lập → Giám đốc trên BẢN CỨNG.
-- CHẠY TAY trong Supabase SQL Editor TRƯỚC khi deploy. Idempotent (chạy lại an toàn).
--
-- 1. product_shift_report_snapshots.sign_boxes — toạ độ khung ký (mm, gốc trên-trái) builder trả về lúc tạo bản cứng.
--    Chỉ ghi lúc INSERT (trigger bất biến vẫn chặn UPDATE/DELETE). Bản cứng cũ = NULL ⇒ không ký được (người dùng chốt).
-- 2. product_report_sign_requests — bảng nối bản cứng ↔ yêu cầu ký (yeu_cau_ky). Mỗi bản cứng tối đa 1 yêu cầu còn hiệu lực
--    (cho_ky | tra_ve | da_ky); gửi lại sau Trả về ⇒ dòng cũ → huy, thêm dòng mới. RLS chỉ SELECT, ghi qua service role.

ALTER TABLE public.product_shift_report_snapshots
  ADD COLUMN IF NOT EXISTS sign_boxes jsonb;

COMMENT ON COLUMN public.product_shift_report_snapshots.sign_boxes IS
  'Toạ độ khung ký F11/F12 {pageHeightMm, roles:{nguoi_lap|giam_doc:{page, chuKyBox, tenBox}}} (mm). NULL = bản cứng trước GĐ4, không ký số được.';

CREATE TABLE IF NOT EXISTS public.product_report_sign_requests (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  factory_id    uuid NOT NULL REFERENCES public.factories(id) ON DELETE CASCADE,
  snapshot_id   uuid NOT NULL REFERENCES public.product_shift_report_snapshots(id) ON DELETE RESTRICT,
  ngay_sx       date NOT NULL,
  loai          text NOT NULL CHECK (loai IN ('F11', 'F12')),
  yeu_cau_ky_id uuid NOT NULL REFERENCES public.yeu_cau_ky(id) ON DELETE RESTRICT,
  trang_thai    text NOT NULL DEFAULT 'cho_ky' CHECK (trang_thai IN ('cho_ky', 'tra_ve', 'da_ky', 'huy')),
  nguoi_lap_id  uuid REFERENCES auth.users(id),
  giam_doc_id   uuid REFERENCES auth.users(id),
  gui_ky_boi    uuid REFERENCES auth.users(id),
  gui_ky_luc    timestamptz NOT NULL DEFAULT now(),
  huy_ly_do     text,
  cap_nhat_luc  timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_product_report_sign_active
  ON public.product_report_sign_requests (snapshot_id)
  WHERE trang_thai IN ('cho_ky', 'tra_ve', 'da_ky');

CREATE UNIQUE INDEX IF NOT EXISTS uniq_product_report_sign_yeu_cau
  ON public.product_report_sign_requests (yeu_cau_ky_id);

CREATE INDEX IF NOT EXISTS idx_product_report_sign_day
  ON public.product_report_sign_requests (factory_id, ngay_sx, loai);

ALTER TABLE public.product_report_sign_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS product_report_sign_requests_select ON public.product_report_sign_requests;
CREATE POLICY product_report_sign_requests_select ON public.product_report_sign_requests
  FOR SELECT TO authenticated
  USING (
    factory_id = public.current_profile_factory_id()
    AND (public.current_profile_role() = 'admin'
         OR public.current_profile_has_permission('product.view')
         OR public.current_profile_has_permission('product.report_daily'))
  );
-- Không có policy INSERT/UPDATE/DELETE: chỉ route server (service role) ghi.

-- Kiểm sau khi chạy:
-- SELECT column_name FROM information_schema.columns WHERE table_name = 'product_shift_report_snapshots' AND column_name = 'sign_boxes';
-- SELECT count(*) FROM public.product_report_sign_requests;
