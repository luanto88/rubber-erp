-- Thêm cột đánh dấu đơn hàng thuộc diện EUDR (Có/Không)
ALTER TABLE export_orders
  ADD COLUMN IF NOT EXISTS is_eudr BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN export_orders.is_eudr IS 'Đánh dấu đơn hàng thuộc diện EUDR (Có/Không)';

-- Cập nhật dữ liệu hiện có cho 3 khách hàng Kumho, PHR và NBS
UPDATE export_orders eo
SET is_eudr = true
FROM customers c
WHERE eo.customer_id = c.id
  AND (
    UPPER(COALESCE(c.ma_kh, '')) LIKE '%KUMHO%'
    OR UPPER(COALESCE(c.ten_kh_en, '')) LIKE '%KUMHO%'
    OR UPPER(COALESCE(c.ma_kh, '')) LIKE '%PHR%'
    OR UPPER(COALESCE(c.ten_kh_en, '')) LIKE '%PHUOC HOA%'
    OR UPPER(COALESCE(c.ma_kh, '')) LIKE '%NBS%'
    OR UPPER(COALESCE(c.ten_kh_en, '')) LIKE '%NEWBUSTAR%'
  );

UPDATE export_orders
SET is_eudr = true
WHERE is_eudr = false
  AND (
    UPPER(COALESCE(ma_don, '')) LIKE 'XH-KUMHO-%'
    OR UPPER(COALESCE(ma_don, '')) LIKE 'XH-PHR-%'
    OR UPPER(COALESCE(ma_don, '')) LIKE 'XH-NBS-%'
  );
