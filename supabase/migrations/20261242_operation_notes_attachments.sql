-- Bổ sung đính kèm tệp (PDF, Word, Excel, ZIP, TXT...) cho module Ghi chú nhanh (/dashboard/notes)
-- Ngoài cột image_urls hiện có (ảnh lưu ở bucket order-files), thêm cột attachments JSONB
-- lưu metadata đầy đủ của tệp đính kèm [{ url, path, name, size, type }] để giữ nguyên
-- tên tệp gốc có dấu tiếng Việt và dung lượng hiển thị.
--
-- Tạo bucket riêng `note-files` (không dùng chung `order-files` vì /api/storage/upload-image
-- chủ động giữ `order-files` chỉ nhận ảnh PNG/JPEG/WebP).

ALTER TABLE public.operation_notes
  ADD COLUMN IF NOT EXISTS attachments JSONB NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'operation_notes_attachments_is_array'
      AND conrelid = 'public.operation_notes'::regclass
  ) THEN
    ALTER TABLE public.operation_notes
      ADD CONSTRAINT operation_notes_attachments_is_array
      CHECK (jsonb_typeof(attachments) = 'array');
  END IF;
END $$;

-- Bucket note-files: 20MB, không khóa cứng MIME để hỗ trợ PDF/Office/CSV/TXT/ZIP...
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES (
  'note-files',
  'note-files',
  true,
  20971520
)
ON CONFLICT (id) DO NOTHING;

-- RLS Storage theo đúng chuẩn nhà máy (khớp eudr-files / inventory-files lockdown):
-- Path convention: {factory_id}/notes/{timestamp}_{rand}_{sanitized_filename}
DROP POLICY IF EXISTS "Note files public read" ON storage.objects;
CREATE POLICY "Note files public read"
  ON storage.objects
  FOR SELECT
  USING (bucket_id = 'note-files');

DROP POLICY IF EXISTS "Note files insert own factory" ON storage.objects;
CREATE POLICY "Note files insert own factory"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'note-files'
    AND (storage.foldername(name))[1] = public.current_profile_factory_id()::text
  );

DROP POLICY IF EXISTS "Note files update own factory" ON storage.objects;
CREATE POLICY "Note files update own factory"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'note-files'
    AND (storage.foldername(name))[1] = public.current_profile_factory_id()::text
  )
  WITH CHECK (
    bucket_id = 'note-files'
    AND (storage.foldername(name))[1] = public.current_profile_factory_id()::text
  );

DROP POLICY IF EXISTS "Note files delete own factory" ON storage.objects;
CREATE POLICY "Note files delete own factory"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'note-files'
    AND (storage.foldername(name))[1] = public.current_profile_factory_id()::text
  );
