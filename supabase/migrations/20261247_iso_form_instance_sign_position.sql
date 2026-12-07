-- Sửa sau test GĐ4 (2026-12-06). CHẠY TAY trong Supabase SQL Editor TRƯỚC khi deploy. Idempotent.
--
-- 1. Thực hiện hồ sơ ISO: vị trí ký LƯU RIÊNG từng hồ sơ. Mẫu của biểu mẫu (mau_vi_tri) chỉ còn là GỢI Ý — mỗi hồ sơ phải
--    được người tạo / người ký bước 1 xác nhận vị trí 1 lần cho ĐÚNG file hiện tại (thay file ⇒ phải xác nhận lại).
--    vi_tri_ky = {khung:[...SignTemplateBox], loai_tai_lieu, luc}; màn ký đọc vi_tri_ky trước, không có mới đọc mau_vi_tri.
-- 2. Mã xác thực công khai của bản cứng (dấu "Phiếu được xác nhận nhập kho bởi …" F09 và "Phiếu đã được duyệt bởi …" F01/F02):
--    link trên PDF trỏ /xac-thuc-ban-cung/<verify_token>. Chỉ ghi lúc INSERT (trigger bất biến vẫn chặn UPDATE).

ALTER TABLE public.iso_form_instances
  ADD COLUMN IF NOT EXISTS vi_tri_ky jsonb,
  ADD COLUMN IF NOT EXISTS vi_tri_ky_xac_nhan_at timestamptz,
  ADD COLUMN IF NOT EXISTS vi_tri_ky_xac_nhan_boi uuid,
  ADD COLUMN IF NOT EXISTS vi_tri_ky_file_goc text;

COMMENT ON COLUMN public.iso_form_instances.vi_tri_ky IS
  'Vị trí ký riêng của hồ sơ {khung, loai_tai_lieu, luc} — ghi ở màn Cài đặt vị trí ký. NULL = dùng mẫu biểu mẫu (hồ sơ cũ).';
COMMENT ON COLUMN public.iso_form_instances.vi_tri_ky_file_goc IS
  'draft_file_url tại lúc xác nhận vị trí. Khác draft_file_url hiện tại (thay file) ⇒ phải cài đặt lại trước khi ký bước 1.';

-- Hồ sơ đã gửi / đã duyệt / đã có người ký: coi như đã xác nhận (không đổi luồng đang chạy).
UPDATE public.iso_form_instances
SET vi_tri_ky_xac_nhan_at = COALESCE(ky_soan_thao_at, updated_at, now()),
    vi_tri_ky_file_goc = draft_file_url
WHERE vi_tri_ky_xac_nhan_at IS NULL
  AND trang_thai NOT IN ('draft', 'tra_ve');

ALTER TABLE public.product_shift_report_snapshots
  ADD COLUMN IF NOT EXISTS verify_token uuid;
CREATE UNIQUE INDEX IF NOT EXISTS uniq_product_shift_report_snapshots_verify_token
  ON public.product_shift_report_snapshots (verify_token) WHERE verify_token IS NOT NULL;

ALTER TABLE public.attendance_sheet_snapshots
  ADD COLUMN IF NOT EXISTS verify_token uuid;
CREATE UNIQUE INDEX IF NOT EXISTS uniq_attendance_sheet_snapshots_verify_token
  ON public.attendance_sheet_snapshots (verify_token) WHERE verify_token IS NOT NULL;

-- Kiểm sau khi chạy:
-- SELECT count(*) FILTER (WHERE vi_tri_ky_xac_nhan_at IS NOT NULL), count(*) FROM public.iso_form_instances;
-- SELECT column_name FROM information_schema.columns WHERE column_name = 'verify_token';
