-- 2026-12-11 — Sổ theo dõi hóa chất đánh đông (NMCB-QT01-F14) + Gửi ký số 2 cấp & đồng bộ ISO:
-- 1) Bảng `latex_chem_report_snapshots` lưu bản cứng PDF theo kỳ + toạ độ khung ký (`sign_boxes`) + liên kết `yeu_cau_ky`
-- 2) Mở rộng CHECK của `iso_generated_records` thêm loai `'F14'`
-- Chạy tay trên Supabase SQL Editor SAU 20261261, TRƯỚC deploy. Idempotent.

CREATE TABLE IF NOT EXISTS public.latex_chem_report_snapshots (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  factory_id      UUID NOT NULL REFERENCES public.factories(id) ON DELETE CASCADE,
  ma_tai_lieu     TEXT NOT NULL DEFAULT 'NMCB-QT01-F14',
  tu_ngay         DATE NOT NULL,
  den_ngay        DATE NOT NULL,
  bo_loc          JSONB NOT NULL DEFAULT '{}'::jsonb,
  tong_ho         INTEGER NOT NULL DEFAULT 0,
  tong_qk_kg      NUMERIC(14,2) NOT NULL DEFAULT 0,
  storage_bucket  TEXT NOT NULL DEFAULT 'iso-documents',
  storage_path    TEXT NOT NULL,
  file_name       TEXT NOT NULL,
  sha256          TEXT NULL,
  sign_boxes      JSONB NULL,
  yeu_cau_ky_id   UUID NULL REFERENCES public.yeu_cau_ky(id) ON DELETE SET NULL,
  trang_thai      TEXT NOT NULL DEFAULT 'chua_gui_ky'
                  CHECK (trang_thai IN ('chua_gui_ky', 'cho_ky', 'tra_ve', 'da_phe_duyet', 'huy')),
  nguoi_lap_id    UUID NULL REFERENCES auth.users(id),
  giam_doc_id     UUID NULL REFERENCES auth.users(id),
  created_by      UUID NULL REFERENCES auth.users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT latex_chem_report_snapshots_date_range_chk CHECK (den_ngay >= tu_ngay)
);

COMMENT ON TABLE public.latex_chem_report_snapshots IS
  'Bản cứng Sổ theo dõi hóa chất đánh đông (NMCB-QT01-F14) theo kỳ, gắn luồng ký số 2 cấp & đồng bộ Thực hiện hồ sơ ISO.';

CREATE INDEX IF NOT EXISTS idx_latex_chem_report_snapshots_factory_created
  ON public.latex_chem_report_snapshots (factory_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_latex_chem_report_snapshots_factory_period
  ON public.latex_chem_report_snapshots (factory_id, tu_ngay DESC, den_ngay DESC);

CREATE INDEX IF NOT EXISTS idx_latex_chem_report_snapshots_yeu_cau
  ON public.latex_chem_report_snapshots (yeu_cau_ky_id)
  WHERE yeu_cau_ky_id IS NOT NULL;

ALTER TABLE public.latex_chem_report_snapshots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS latex_chem_report_snapshots_select ON public.latex_chem_report_snapshots;
CREATE POLICY latex_chem_report_snapshots_select ON public.latex_chem_report_snapshots
  FOR SELECT TO authenticated
  USING (
    factory_id = public.current_profile_factory_id()
    AND (
      public.current_profile_is_admin()
      OR public.current_profile_has_permission('storage.view')
      OR public.current_profile_has_permission('storage.create')
      OR public.current_profile_has_permission('storage.edit')
      OR public.current_profile_has_permission('storage.latex_f04_approve')
      OR public.current_profile_has_permission('iso.view_library')
      OR public.current_profile_has_permission('iso.forms.view_all')
      OR nguoi_lap_id = auth.uid()
      OR giam_doc_id = auth.uid()
      OR created_by = auth.uid()
    )
  );
-- Không có policy INSERT/UPDATE/DELETE cho client — mọi thao tác ghi đi qua API route (service_role).

-- Mở rộng CHECK của `iso_generated_records` thêm 'F14'
DO $$
DECLARE
  r RECORD;
BEGIN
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
      ADD CONSTRAINT iso_generated_records_loai_check CHECK (loai IN ('F09', 'F11', 'F12', 'F01', 'F02', 'F04', 'F14'));
  END IF;
END $$;
