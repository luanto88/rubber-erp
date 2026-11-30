-- ============================================================
-- GĐ9 kế hoạch khắc phục (2026-11-30): danh sách Bảo trì / Kho vật tư mặc định chỉ hiện dòng "Của tôi".
-- Quyền mới cho phép xem TẤT CẢ (toggle "Của tôi | Tất cả"):
--   maintenance.view_all — xem tất cả biên bản bảo trì
--   inventory.view_all   — xem tất cả phiếu nhập / xuất / chuyển kho
--
-- CẤP SẴN (người dùng chốt 2026-11-30) để không ai mất việc:
--   maintenance.view_all ⇒ role / tài khoản đang có maintenance.approve
--   inventory.view_all   ⇒ role / tài khoản đang có inventory.post (thủ kho ghi sổ phiếu người khác lập)
-- Admin luôn xem được tất cả (hasPermission).
--
-- Chỉ lọc DANH SÁCH ở giao diện — RLS không đổi (trang chi tiết mở bằng QR / link vẫn xem được).
-- CHẠY TAY trong Supabase SQL Editor TRƯỚC khi deploy code. Idempotent — chạy lại an toàn.
-- ============================================================

BEGIN;

INSERT INTO permissions (code, module_name, action_name)
VALUES
  ('maintenance.view_all', 'maintenance', 'view_all'),
  ('inventory.view_all', 'inventory', 'view_all')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permissions (role, permission_code)
SELECT DISTINCT rp.role, 'maintenance.view_all'
FROM role_permissions rp
WHERE rp.permission_code = 'maintenance.approve'
ON CONFLICT DO NOTHING;

INSERT INTO user_permissions (user_id, permission_code, granted)
SELECT DISTINCT up.user_id, 'maintenance.view_all', true
FROM user_permissions up
WHERE up.permission_code = 'maintenance.approve' AND up.granted = true
ON CONFLICT (user_id, permission_code) DO NOTHING;

INSERT INTO role_permissions (role, permission_code)
SELECT DISTINCT rp.role, 'inventory.view_all'
FROM role_permissions rp
WHERE rp.permission_code = 'inventory.post'
ON CONFLICT DO NOTHING;

INSERT INTO user_permissions (user_id, permission_code, granted)
SELECT DISTINCT up.user_id, 'inventory.view_all', true
FROM user_permissions up
WHERE up.permission_code = 'inventory.post' AND up.granted = true
ON CONFLICT (user_id, permission_code) DO NOTHING;

COMMIT;

-- Kiểm tra sau khi chạy: mỗi cặp nên bằng nhau.
-- SELECT
--   (SELECT count(*) FROM user_permissions WHERE permission_code = 'maintenance.approve' AND granted) AS co_duyet_bt,
--   (SELECT count(*) FROM user_permissions WHERE permission_code = 'maintenance.view_all' AND granted) AS co_xem_tat_ca_bt,
--   (SELECT count(*) FROM user_permissions WHERE permission_code = 'inventory.post' AND granted) AS co_ghi_so,
--   (SELECT count(*) FROM user_permissions WHERE permission_code = 'inventory.view_all' AND granted) AS co_xem_tat_ca_kho;
