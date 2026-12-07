-- GĐ5 (2026-12-07): "Phiếu hệ thống" trong Thực hiện hồ sơ ISO. CHẠY TAY trong Supabase SQL Editor TRƯỚC khi deploy.
-- Idempotent (chạy lại an toàn).
--
-- Phiếu do hệ thống dựng (F09 / F11 / F12 Thành phẩm, F01 / F02 Chấm công) tự "đẩy" sang Thực hiện hồ sơ ISO thành hồ sơ của
-- đúng biểu mẫu (theo mã tài liệu in trên phiếu) — thay cho việc tải về rồi upload tay. Mỗi BẢN CỨNG = 1 dòng (nguồn = bảng
-- bản cứng + id). Ký F11/F12 vẫn ở Thành phẩm (GĐ4); dòng này chỉ đồng bộ trạng thái. F09, F01/F02 không ký số ⇒ "Đã phê duyệt".
-- Biểu mẫu chưa có / hết hiệu lực trong kho ISO ⇒ iso_document_id NULL (giao diện cảnh báo, tự gắn lại khi có).
-- RLS chỉ SELECT; ghi qua service role (src/lib/iso/generated-records.ts).

CREATE TABLE IF NOT EXISTS public.iso_generated_records (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  factory_id          uuid NOT NULL REFERENCES public.factories(id) ON DELETE CASCADE,
  ma_tai_lieu         text NOT NULL,
  iso_document_id     uuid REFERENCES public.iso_documents(id) ON DELETE SET NULL,
  phong_ban           text,
  tieu_de             text NOT NULL,
  modun               text NOT NULL CHECK (modun IN ('product', 'attendance')),
  loai                text NOT NULL CHECK (loai IN ('F09', 'F11', 'F12', 'F01', 'F02')),
  ngay                date NOT NULL,
  day_chuyen          text,
  nguon_table         text NOT NULL,
  nguon_id            uuid NOT NULL,
  storage_bucket      text NOT NULL,
  storage_path        text NOT NULL,
  file_name           text,
  sha256              text,
  verify_token        uuid,
  yeu_cau_ky_id       uuid REFERENCES public.yeu_cau_ky(id) ON DELETE SET NULL,
  trang_thai          text NOT NULL DEFAULT 'da_phe_duyet'
                      CHECK (trang_thai IN ('chua_gui_ky', 'cho_ky', 'tra_ve', 'da_phe_duyet', 'het_hieu_luc')),
  nguoi_lap_id        uuid REFERENCES auth.users(id),
  nguoi_ky_ids        uuid[] NOT NULL DEFAULT '{}',
  nguoi_phe_duyet_ten text,
  phe_duyet_luc       timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uniq_iso_generated_records_nguon UNIQUE (nguon_table, nguon_id)
);

COMMENT ON TABLE public.iso_generated_records IS
  'Phiếu hệ thống (bản cứng F09/F11/F12/F01/F02) hiện trong Thực hiện hồ sơ ISO. Ghi qua service role. GĐ5 2026-12-07.';

CREATE INDEX IF NOT EXISTS idx_iso_generated_records_factory_ngay ON public.iso_generated_records (factory_id, ngay DESC);
CREATE INDEX IF NOT EXISTS idx_iso_generated_records_factory_ma ON public.iso_generated_records (factory_id, ma_tai_lieu);
CREATE INDEX IF NOT EXISTS idx_iso_generated_records_yeu_cau ON public.iso_generated_records (yeu_cau_ky_id) WHERE yeu_cau_ky_id IS NOT NULL;

ALTER TABLE public.iso_generated_records ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS iso_generated_records_select ON public.iso_generated_records;
CREATE POLICY iso_generated_records_select ON public.iso_generated_records
  FOR SELECT TO authenticated
  USING (
    factory_id = public.current_profile_factory_id()
    AND (
      public.current_profile_has_permission('iso.forms.view_all')
      OR public.current_profile_has_permission('iso.view_library')
      OR nguoi_lap_id = auth.uid()
      OR auth.uid() = ANY (nguoi_ky_ids)
    )
  );
-- Không có policy INSERT / UPDATE / DELETE ⇒ chỉ service role ghi được.

-- Kiểm sau khi chạy:
-- SELECT count(*) FROM public.iso_generated_records;
-- SELECT polname FROM pg_policy WHERE polrelid = 'public.iso_generated_records'::regclass;
