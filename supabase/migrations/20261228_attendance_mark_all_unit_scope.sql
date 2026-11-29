-- GĐ2 kế hoạch khắc phục 2026-11-29 (#5): quyền "chấm công & điểm danh toàn nhà máy" (attendance.mark_all) thu hẹp thành
-- TOÀN ĐƠN VỊ — chỉ nhân sự cùng phòng ban / nhà máy với hồ sơ của người được cấp quyền (người dùng chốt).
-- Xem / chấm công nhân sự đơn vị khác: admin; XEM toàn nhà máy: approve | close_month (văn phòng duyệt / chốt công).
-- Chạy tay TRƯỚC deploy. Idempotent. Chép từ 20261202 (view_staff, mark_staff) và 20261226 (view_all).
-- KHÔNG đổi quyền mở / sửa phiếu điểm danh Ca/Tổ (attendance_can_edit_any_section) — Ca/Tổ đều thuộc nhà máy chế biến.

-- XEM toàn nhà máy: bỏ mark_all (mark_all chỉ xem đơn vị mình qua attendance_can_view_staff).
create or replace function public.attendance_can_view_all()
returns boolean language sql stable security definer set search_path = public as $$
  select public.current_profile_is_admin()
      or public.current_profile_has_permission('attendance.approve')
      or public.current_profile_has_permission('attendance.close_month');
$$;

-- Người đang đăng nhập XEM được công của nhân sự này: chính mình | xem toàn nhà máy | (mark | mark_all) cùng đơn vị.
create or replace function public.attendance_can_view_staff(p_staff_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.maintenance_staff ms
    where ms.id = p_staff_id
      and ms.factory_id = public.current_profile_factory_id()
      and (
        ms.profile_id = auth.uid()
        or public.attendance_can_view_all()
        or ((public.current_profile_has_permission('attendance.mark')
             or public.current_profile_has_permission('attendance.mark_all'))
            and ms.department_id is not null
            and ms.department_id = public.attendance_my_department_id())
      )
  );
$$;

-- CHẤM công tay: admin toàn nhà máy; mark | mark_all chỉ nhân sự cùng đơn vị.
create or replace function public.attendance_can_mark_staff(p_staff_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.maintenance_staff ms
    where ms.id = p_staff_id
      and ms.factory_id = public.current_profile_factory_id()
      and (
        public.current_profile_is_admin()
        or ((public.current_profile_has_permission('attendance.mark')
             or public.current_profile_has_permission('attendance.mark_all'))
            and ms.department_id is not null
            and ms.department_id = public.attendance_my_department_id())
      )
  );
$$;

-- Nhãn quyền hiển thị nằm trong code (ATTENDANCE_PERMISSION_LABELS, src/lib/attendance/types.ts).

-- Kiểm sau khi chạy: người có mark_all nhưng hồ sơ chưa có phòng ban ⇒ sẽ không chấm được ai (cần gán phòng ban).
-- select p.full_name from public.profiles p
--  where exists (select 1 from public.user_permissions up where up.user_id = p.id and up.permission_code = 'attendance.mark_all' and up.granted)
--    and p.department_id is null
--    and not exists (select 1 from public.maintenance_staff ms where ms.profile_id = p.id and ms.department_id is not null);
