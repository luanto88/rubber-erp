-- Số lô thảm mới, trực ca nhập ngay lúc quét kiện; phiếu F07 lấy số này. Thảm cũ không có số lô ("Tận dụng").
-- Chỉ thêm 1 cột, chạy lại nhiều lần được. Chưa chạy: vẫn quét bình thường, số lô thảm mới phải nhập ở tấm KT thiết bị như trước.
alter table public.product_confirm_drafts add column if not exists tham_lo text;
notify pgrst, 'reload schema';
