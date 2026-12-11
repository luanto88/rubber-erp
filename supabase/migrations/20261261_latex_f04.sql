-- 2026-12-11 — Dây chuyền Mủ nước Đợt 2C + Định mức HAS theo mùa (CV50/CV60):
-- 1) Thêm `has_kg_per_tan` (mặc định 1,5 kg/tấn) vào `latex_threshold_versions` (đổi được theo mùa / phiên bản ngày áp dụng)
-- 2) Quyền mới `storage.latex_f04_approve` (duyệt phiếu tiếp nhận đánh đông F04 — seed admin)
-- 3) Bảng `latex_day_approvals` (duyệt 2 lần theo ngày đánh đông: Duyệt tiếp nhận → Chốt cân đối)
--    + `latex_day_approval_logs` (nhật ký insert-only)
-- 4) RPC duyệt / chốt cân đối / huỷ duyệt (admin, bắt buộc lý do)
-- 5) Mở rộng CHECK của `approval_snapshots` (+ 'latex_f04') và `iso_generated_records` (+ modun 'storage', loai 'F04')
-- Chạy tay trên Supabase SQL Editor SAU 20261260, TRƯỚC deploy. Idempotent.

-- ─────────────────────────── 1. Định mức HAS theo mùa (CV50/CV60) ───────────────────────────
ALTER TABLE latex_threshold_versions
  ADD COLUMN IF NOT EXISTS has_kg_per_tan NUMERIC(6,3) NOT NULL DEFAULT 1.5;

ALTER TABLE latex_threshold_versions DROP CONSTRAINT IF EXISTS latex_threshold_versions_has_kg_per_tan_chk;
ALTER TABLE latex_threshold_versions
  ADD CONSTRAINT latex_threshold_versions_has_kg_per_tan_chk CHECK (has_kg_per_tan >= 0 AND has_kg_per_tan <= 50);

-- ─────────────────────────── 2. Phân quyền duyệt F04 ───────────────────────────
INSERT INTO permissions (code, module_name, action_name)
VALUES ('storage.latex_f04_approve', 'storage', 'latex_f04_approve')
ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permissions (role, permission_code)
VALUES ('admin', 'storage.latex_f04_approve')
ON CONFLICT DO NOTHING;

-- ─────────────────────────── 3. Duyệt 2 lần Phiếu F04 theo ngày đánh đông ───────────────────────────
CREATE TABLE IF NOT EXISTS public.latex_day_approvals (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  factory_id        UUID NOT NULL REFERENCES public.factories(id) ON DELETE CASCADE,
  ngay              DATE NOT NULL,
  trang_thai        TEXT NOT NULL DEFAULT 'chua_duyet'
                    CHECK (trang_thai IN ('chua_duyet', 'da_duyet_tiep_nhan', 'da_chot_can_doi')),
  tiep_nhan_by      UUID NULL REFERENCES auth.users(id),
  tiep_nhan_ten     TEXT NULL,
  tiep_nhan_luc     TIMESTAMPTZ NULL,
  can_doi_by        UUID NULL REFERENCES auth.users(id),
  can_doi_ten       TEXT NULL,
  can_doi_luc       TIMESTAMPTZ NULL,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (factory_id, ngay)
);

CREATE INDEX IF NOT EXISTS idx_latex_day_approvals_factory_ngay
  ON public.latex_day_approvals (factory_id, ngay DESC);

CREATE TABLE IF NOT EXISTS public.latex_day_approval_logs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  factory_id  UUID NOT NULL REFERENCES public.factories(id) ON DELETE CASCADE,
  ngay        DATE NOT NULL,
  hanh_dong   TEXT NOT NULL CHECK (hanh_dong IN ('duyet_tiep_nhan', 'chot_can_doi', 'huy_tiep_nhan', 'huy_can_doi')),
  actor_id    UUID NULL REFERENCES auth.users(id),
  actor_ten   TEXT NOT NULL,
  ly_do       TEXT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_latex_day_approval_logs_factory_ngay
  ON public.latex_day_approval_logs (factory_id, ngay DESC, created_at DESC);

-- Nhật ký bất biến (insert-only)
CREATE OR REPLACE FUNCTION public.latex_day_approval_logs_immutable()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Nhật ký duyệt phiếu F04 chỉ được thêm mới, không được sửa hoặc xoá.';
END;
$$;

DROP TRIGGER IF EXISTS trg_latex_day_approval_logs_immutable ON public.latex_day_approval_logs;
CREATE TRIGGER trg_latex_day_approval_logs_immutable
  BEFORE UPDATE OR DELETE ON public.latex_day_approval_logs
  FOR EACH ROW EXECUTE FUNCTION public.latex_day_approval_logs_immutable();

ALTER TABLE public.latex_day_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.latex_day_approval_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS latex_day_approvals_select ON public.latex_day_approvals;
CREATE POLICY latex_day_approvals_select ON public.latex_day_approvals
  FOR SELECT TO authenticated
  USING (factory_id = public.current_profile_factory_id());

DROP POLICY IF EXISTS latex_day_approval_logs_select ON public.latex_day_approval_logs;
CREATE POLICY latex_day_approval_logs_select ON public.latex_day_approval_logs
  FOR SELECT TO authenticated
  USING (factory_id = public.current_profile_factory_id());

-- Helper lấy tên hiển thị của user hiện tại
CREATE OR REPLACE FUNCTION public.latex_current_actor_name()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(NULLIF(btrim(full_name), ''), NULLIF(btrim(username), ''), 'Người duyệt')
  FROM public.profiles
  WHERE id = auth.uid()
  LIMIT 1
$$;

-- Lần 1: Duyệt tiếp nhận (yêu cầu >= 1 hồ trong ngày và mọi hồ đã Đóng trở lên)
CREATE OR REPLACE FUNCTION public.latex_f04_approve_tiep_nhan(p_ngay DATE)
RETURNS public.latex_day_approvals
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_factory   UUID := public.current_profile_factory_id();
  v_uid       UUID := auth.uid();
  v_actor     TEXT;
  v_total     INTEGER;
  v_receiving INTEGER;
  v_rec       public.latex_day_approvals;
BEGIN
  IF v_uid IS NULL OR v_factory IS NULL THEN
    RAISE EXCEPTION 'Phiên đăng nhập không hợp lệ.';
  END IF;
  IF NOT (public.current_profile_is_admin() OR public.current_profile_has_permission('storage.latex_f04_approve')) THEN
    RAISE EXCEPTION 'Bạn không có quyền duyệt phiếu F04.';
  END IF;
  IF p_ngay IS NULL THEN
    RAISE EXCEPTION 'Thiếu ngày đánh đông.';
  END IF;

  SELECT COUNT(*),
         COUNT(*) FILTER (WHERE n.trang_thai = 'Đang nhận')
    INTO v_total, v_receiving
  FROM public.latex_tanks t
  JOIN public.ngans n ON n.id = t.ngan_id
  WHERE t.factory_id = v_factory AND t.ngay_danh_dong = p_ngay;

  IF v_total = 0 THEN
    RAISE EXCEPTION 'Ngày % chưa có hồ hỗn hợp nào.', to_char(p_ngay, 'DD/MM/YYYY');
  END IF;
  IF v_receiving > 0 THEN
    RAISE EXCEPTION 'Còn % hồ đang ở trạng thái "Đang nhận" — cần đóng hết hồ trước khi duyệt tiếp nhận.', v_receiving;
  END IF;

  v_actor := COALESCE(public.latex_current_actor_name(), 'Người duyệt');

  INSERT INTO public.latex_day_approvals (
    factory_id, ngay, trang_thai, tiep_nhan_by, tiep_nhan_ten, tiep_nhan_luc, updated_at
  ) VALUES (
    v_factory, p_ngay, 'da_duyet_tiep_nhan', v_uid, v_actor, now(), now()
  )
  ON CONFLICT (factory_id, ngay) DO UPDATE SET
    trang_thai    = CASE
                      WHEN public.latex_day_approvals.trang_thai = 'da_chot_can_doi' THEN 'da_chot_can_doi'
                      ELSE 'da_duyet_tiep_nhan'
                    END,
    tiep_nhan_by  = v_uid,
    tiep_nhan_ten = v_actor,
    tiep_nhan_luc = now(),
    updated_at    = now()
  RETURNING * INTO v_rec;

  INSERT INTO public.latex_day_approval_logs (factory_id, ngay, hanh_dong, actor_id, actor_ten)
  VALUES (v_factory, p_ngay, 'duyet_tiep_nhan', v_uid, v_actor);

  RETURN v_rec;
END;
$$;

-- Lần 2: Chốt cân đối (yêu cầu đã duyệt tiếp nhận & mọi hồ đã "Đã sản xuất")
CREATE OR REPLACE FUNCTION public.latex_f04_approve_can_doi(p_ngay DATE)
RETURNS public.latex_day_approvals
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_factory  UUID := public.current_profile_factory_id();
  v_uid      UUID := auth.uid();
  v_actor    TEXT;
  v_total    INTEGER;
  v_not_done INTEGER;
  v_cur      public.latex_day_approvals;
  v_rec      public.latex_day_approvals;
BEGIN
  IF v_uid IS NULL OR v_factory IS NULL THEN
    RAISE EXCEPTION 'Phiên đăng nhập không hợp lệ.';
  END IF;
  IF NOT (public.current_profile_is_admin() OR public.current_profile_has_permission('storage.latex_f04_approve')) THEN
    RAISE EXCEPTION 'Bạn không có quyền chốt cân đối phiếu F04.';
  END IF;
  IF p_ngay IS NULL THEN
    RAISE EXCEPTION 'Thiếu ngày đánh đông.';
  END IF;

  SELECT * INTO v_cur
  FROM public.latex_day_approvals
  WHERE factory_id = v_factory AND ngay = p_ngay
  FOR UPDATE;

  IF NOT FOUND OR v_cur.tiep_nhan_luc IS NULL THEN
    RAISE EXCEPTION 'Cần "Duyệt tiếp nhận" (lần 1) trước khi "Chốt cân đối" (lần 2).';
  END IF;

  SELECT COUNT(*),
         COUNT(*) FILTER (WHERE n.trang_thai <> 'Đã sản xuất')
    INTO v_total, v_not_done
  FROM public.latex_tanks t
  JOIN public.ngans n ON n.id = t.ngan_id
  WHERE t.factory_id = v_factory AND t.ngay_danh_dong = p_ngay;

  IF v_total = 0 THEN
    RAISE EXCEPTION 'Ngày % chưa có hồ hỗn hợp nào.', to_char(p_ngay, 'DD/MM/YYYY');
  END IF;
  IF v_not_done > 0 THEN
    RAISE EXCEPTION 'Còn % hồ chưa "Đã sản xuất" — chờ ra lò đủ thành phẩm rồi mới chốt cân đối.', v_not_done;
  END IF;

  v_actor := COALESCE(public.latex_current_actor_name(), 'Người duyệt');

  UPDATE public.latex_day_approvals SET
    trang_thai  = 'da_chot_can_doi',
    can_doi_by  = v_uid,
    can_doi_ten = v_actor,
    can_doi_luc = now(),
    updated_at  = now()
  WHERE id = v_cur.id
  RETURNING * INTO v_rec;

  INSERT INTO public.latex_day_approval_logs (factory_id, ngay, hanh_dong, actor_id, actor_ten)
  VALUES (v_factory, p_ngay, 'chot_can_doi', v_uid, v_actor);

  RETURN v_rec;
END;
$$;

-- Huỷ duyệt (chỉ admin, bắt buộc lý do): p_stage = 'can_doi' (lùi về duyệt tiếp nhận) | 'tiep_nhan' (về chưa duyệt)
CREATE OR REPLACE FUNCTION public.latex_f04_unapprove(p_ngay DATE, p_stage TEXT, p_ly_do TEXT)
RETURNS public.latex_day_approvals
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_factory UUID := public.current_profile_factory_id();
  v_uid     UUID := auth.uid();
  v_actor   TEXT;
  v_reason  TEXT := btrim(COALESCE(p_ly_do, ''));
  v_cur     public.latex_day_approvals;
  v_rec     public.latex_day_approvals;
BEGIN
  IF v_uid IS NULL OR v_factory IS NULL THEN
    RAISE EXCEPTION 'Phiên đăng nhập không hợp lệ.';
  END IF;
  IF NOT public.current_profile_is_admin() THEN
    RAISE EXCEPTION 'Chỉ admin được huỷ duyệt phiếu F04.';
  END IF;
  IF v_reason = '' THEN
    RAISE EXCEPTION 'Vui lòng nhập lý do huỷ duyệt.';
  END IF;
  IF p_stage NOT IN ('tiep_nhan', 'can_doi') THEN
    RAISE EXCEPTION 'Giai đoạn huỷ duyệt không hợp lệ.';
  END IF;

  SELECT * INTO v_cur
  FROM public.latex_day_approvals
  WHERE factory_id = v_factory AND ngay = p_ngay
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ngày % chưa có trạng thái duyệt F04.', to_char(p_ngay, 'DD/MM/YYYY');
  END IF;

  v_actor := COALESCE(public.latex_current_actor_name(), 'Admin');

  IF p_stage = 'can_doi' THEN
    UPDATE public.latex_day_approvals SET
      trang_thai  = CASE WHEN tiep_nhan_luc IS NOT NULL THEN 'da_duyet_tiep_nhan' ELSE 'chua_duyet' END,
      can_doi_by  = NULL,
      can_doi_ten = NULL,
      can_doi_luc = NULL,
      updated_at  = now()
    WHERE id = v_cur.id
    RETURNING * INTO v_rec;

    INSERT INTO public.latex_day_approval_logs (factory_id, ngay, hanh_dong, actor_id, actor_ten, ly_do)
    VALUES (v_factory, p_ngay, 'huy_can_doi', v_uid, v_actor, v_reason);
  ELSE
    UPDATE public.latex_day_approvals SET
      trang_thai    = 'chua_duyet',
      tiep_nhan_by  = NULL,
      tiep_nhan_ten = NULL,
      tiep_nhan_luc = NULL,
      can_doi_by    = NULL,
      can_doi_ten   = NULL,
      can_doi_luc   = NULL,
      updated_at    = now()
    WHERE id = v_cur.id
    RETURNING * INTO v_rec;

    INSERT INTO public.latex_day_approval_logs (factory_id, ngay, hanh_dong, actor_id, actor_ten, ly_do)
    VALUES (v_factory, p_ngay, 'huy_tiep_nhan', v_uid, v_actor, v_reason);
  END IF;

  RETURN v_rec;
END;
$$;

-- ─────────────────────────── 4. Mở rộng CHECK cho approval_snapshots & iso_generated_records ───────────────────────────
DO $$
DECLARE
  r RECORD;
BEGIN
  IF to_regclass('public.approval_snapshots') IS NOT NULL THEN
    FOR r IN
      SELECT conname FROM pg_constraint
      WHERE conrelid = 'public.approval_snapshots'::regclass
        AND contype = 'c'
        AND pg_get_constraintdef(oid) LIKE '%loai%'
    LOOP
      EXECUTE format('ALTER TABLE public.approval_snapshots DROP CONSTRAINT IF EXISTS %I', r.conname);
    END LOOP;
    ALTER TABLE public.approval_snapshots
      ADD CONSTRAINT approval_snapshots_loai_check CHECK (loai IN (
        'dispatch', 'output_day', 'export_order',
        'inventory_receipt', 'inventory_issue', 'inventory_transfer',
        'latex_f04'
      ));
  END IF;

  IF to_regclass('public.iso_generated_records') IS NOT NULL THEN
    FOR r IN
      SELECT conname FROM pg_constraint
      WHERE conrelid = 'public.iso_generated_records'::regclass
        AND contype = 'c'
        AND (pg_get_constraintdef(oid) LIKE '%modun%' OR pg_get_constraintdef(oid) LIKE '%loai%')
    LOOP
      EXECUTE format('ALTER TABLE public.iso_generated_records DROP CONSTRAINT IF EXISTS %I', r.conname);
    END LOOP;
    ALTER TABLE public.iso_generated_records
      ADD CONSTRAINT iso_generated_records_modun_check CHECK (modun IN ('product', 'attendance', 'storage'));
    ALTER TABLE public.iso_generated_records
      ADD CONSTRAINT iso_generated_records_loai_check CHECK (loai IN ('F09', 'F11', 'F12', 'F01', 'F02', 'F04'));
  END IF;
END $$;
