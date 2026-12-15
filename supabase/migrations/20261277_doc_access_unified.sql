-- ============================================================================
-- 20261277 — Quy tắc thống nhất "ai xem được gì" cho ISO + Văn bản nội bộ (2026-12-15)
-- Khớp src/lib/doc-access/rules.ts. CHẠY TAY TRÊN SUPABASE SQL EDITOR TRƯỚC KHI DEPLOY.
--
-- - Toàn nhà máy: admin | iso.forms.view_all (hồ sơ ISO) | Ban TỔNG giám đốc (TGĐ / Phó TGĐ).
--   GĐ / Phó GĐ nhà máy = cấp lãnh đạo phòng ban, KHÔNG xem toàn nhà máy.
--   `iso.view_library` ("xem kho tài liệu ISO") KHÔNG còn mở phiếu hệ thống của phòng khác.
-- - Hồ sơ đã điền (phiếu hệ thống + hồ sơ thực hiện lập tay): cùng phòng ban | tham gia | được phân phối.
-- - Văn bản: giữ nguyên 6 nhánh cũ (20260916) + thêm Ban TGĐ.
-- - iso_documents: không đổi (tài liệu gốc có hiệu lực xem toàn công ty — lọc ở giao diện).
-- ============================================================================

BEGIN;

-- 1. Ban Tổng giám đốc theo chức vụ trong Nhân sự (khớp TOP_BOARD_TITLES).
CREATE OR REPLACE FUNCTION public.doc_viewer_is_top_board(p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT p_user_id IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.maintenance_staff s
    WHERE s.profile_id = p_user_id
      AND s.active = true
      AND (
        lower(btrim(coalesce(s.chuc_vu_chinh_quyen, ''))) IN ('tổng giám đốc', 'phó tổng giám đốc')
        OR lower(btrim(coalesce(s.chuc_vu, ''))) IN ('tổng giám đốc', 'phó tổng giám đốc')
      )
  );
$$;
REVOKE ALL ON FUNCTION public.doc_viewer_is_top_board(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.doc_viewer_is_top_board(UUID) TO authenticated;

-- 2. Được phân phối mục ISO (SECURITY DEFINER — không phụ thuộc RLS bảng người nhận).
CREATE OR REPLACE FUNCTION public.iso_item_distributed_to(
  p_doc_id UUID,
  p_form_id UUID,
  p_system_id UUID,
  p_user_id UUID
) RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT p_user_id IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.iso_distribution_recipients r
    WHERE r.recipient_user_id = p_user_id
      AND (
        (p_doc_id IS NOT NULL AND r.iso_document_id = p_doc_id)
        OR (p_form_id IS NOT NULL AND r.iso_form_instance_id = p_form_id)
        OR (p_system_id IS NOT NULL AND r.iso_generated_record_id = p_system_id)
      )
  );
$$;
REVOKE ALL ON FUNCTION public.iso_item_distributed_to(UUID, UUID, UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.iso_item_distributed_to(UUID, UUID, UUID, UUID) TO authenticated;

-- 3. Phòng ban của hồ sơ thực hiện = phòng ban của biểu mẫu gốc (SECURITY DEFINER tránh vòng RLS iso_documents).
CREATE OR REPLACE FUNCTION public.iso_form_template_dept(p_template_doc_id UUID)
RETURNS TEXT
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT d.phong_ban FROM public.iso_documents d WHERE d.id = p_template_doc_id;
$$;
REVOKE ALL ON FUNCTION public.iso_form_template_dept(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.iso_form_template_dept(UUID) TO authenticated;

-- 4. Phiếu hệ thống — bỏ nhánh iso.view_library, thêm Ban TGĐ.
DROP POLICY IF EXISTS iso_generated_records_select ON public.iso_generated_records;
CREATE POLICY iso_generated_records_select ON public.iso_generated_records
  FOR SELECT TO authenticated
  USING (
    factory_id = public.current_profile_factory_id()
    AND (
      public.current_profile_role() = 'admin'
      OR public.current_profile_has_permission('iso.forms.view_all')
      OR public.doc_viewer_is_top_board(auth.uid())
      OR (phong_ban IS NOT NULL AND upper(phong_ban) = upper(public.van_ban_user_dept_code(auth.uid())))
      OR nguoi_lap_id = auth.uid()
      OR auth.uid() = ANY (nguoi_ky_ids)
      OR public.iso_item_distributed_to(NULL, NULL, iso_generated_records.id, auth.uid())
    )
  );

-- 5. Hồ sơ thực hiện lập tay — trước đây SELECT mở toàn nhà máy (20260908). INSERT / UPDATE / DELETE không đổi.
--    Giữ 3 nhánh cột trực tiếp (nguoi_tao / xem_xet / phe_duyet) để INSERT / UPDATE ... RETURNING không tự khoá.
DROP POLICY IF EXISTS "iso_form_instances_select" ON iso_form_instances;
CREATE POLICY "iso_form_instances_select" ON iso_form_instances
  FOR SELECT TO authenticated
  USING (
    factory_id = public.current_profile_factory_id()
    AND (
      public.current_profile_role() = 'admin'
      OR public.current_profile_has_permission('iso.forms.view_all')
      OR public.doc_viewer_is_top_board(auth.uid())
      OR nguoi_tao = auth.uid()
      OR xem_xet_user_id = auth.uid()
      OR phe_duyet_user_id = auth.uid()
      OR public.iso_steps_include_user(thu_tu_ky_json, auth.uid())
      OR (
        template_doc_id IS NOT NULL
        AND upper(coalesce(public.iso_form_template_dept(template_doc_id), '')) =
            upper(coalesce(public.van_ban_user_dept_code(auth.uid()), '#'))
      )
      OR public.iso_item_distributed_to(NULL, iso_form_instances.id, NULL, auth.uid())
    )
  );

-- 6. Văn bản — chép nguyên 20260916 + nhánh Ban TGĐ.
DROP POLICY IF EXISTS "van_ban_documents_select" ON van_ban_documents;
CREATE POLICY "van_ban_documents_select" ON van_ban_documents
  FOR SELECT USING (
    factory_id IN (SELECT factory_id FROM profiles WHERE id = auth.uid())
    AND public.current_profile_has_permission('documents.view')
    AND (
      EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role = 'admin')
      OR public.doc_viewer_is_top_board(auth.uid())
      OR soan_thao_user_id = auth.uid()
      OR created_by = auth.uid()
      OR phe_duyet_user_id = auth.uid()
      OR public.van_ban_is_participant(van_ban_documents.id, auth.uid())
      OR (
        che_do_xem <> 'gioi_han'
        AND phong_ban IS NOT NULL
        AND phong_ban = public.van_ban_user_dept_code(auth.uid())
      )
    )
  );

COMMIT;

-- ----------------------------------------------------------------------------
-- KIỂM TRA SAU KHI CHẠY (chỉ đọc) — ai đang là Ban TGĐ:
-- SELECT p.username, s.chuc_vu, s.chuc_vu_chinh_quyen
-- FROM maintenance_staff s JOIN profiles p ON p.id = s.profile_id
-- WHERE public.doc_viewer_is_top_board(p.id);
--
-- ROLLBACK: chạy lại mục chính sách tương ứng của 20261254 (phiếu hệ thống), 20260908 (hồ sơ thực hiện),
-- 20260916 (văn bản).
-- ============================================================================
