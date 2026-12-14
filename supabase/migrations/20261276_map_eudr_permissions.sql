-- ============================================================
-- 2026-12-15 — Phân quyền 2 module: Bản đồ lô (`map.view`) & EUDR / Truy xuất (`eudr.view`).
-- Cố ý KHÔNG cấp mặc định cho role manager/user; admin tự có đủ, tài khoản thường do admin tick cấp trong Cài đặt → Phân quyền.
-- Idempotent. Chạy trên Supabase SQL Editor trước khi phân quyền người dùng.
-- ============================================================

insert into public.permissions (code, module_name, action_name) values
  ('map.view', 'map', 'view'),
  ('eudr.view', 'eudr', 'view')
on conflict (code) do nothing;

insert into public.role_permissions (role, permission_code) values
  ('admin', 'map.view'),
  ('admin', 'eudr.view')
on conflict do nothing;
