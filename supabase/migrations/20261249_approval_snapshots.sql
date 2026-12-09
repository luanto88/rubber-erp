-- 2026-12-07: "Bản cứng" PDF + dấu bảo chứng cho các phiếu KHÔNG ký số nhưng có thao tác Duyệt / Ghi sổ:
--   Điều xe (phiếu ngày), Sản lượng ngày, Xuất hàng (đơn xuất), Kho vật tư (phiếu Nhập / Xuất / Chuyển).
-- Cùng cơ chế F09 / F01-F02: lần mở / tải đầu tiên sau khi duyệt, trình duyệt sinh verify_token → dựng PDF có dấu
-- (link /xac-thuc-ban-cung/<token>) → tải lên bucket private → server tải lại, tự tính SHA-256, ghi bản ghi bất biến.
--
-- "Bản hiện hành" = bản mới nhất của (loai, nguon_id) có approval_key khớp trạng thái duyệt hiện tại (server tính).
-- Huỷ duyệt / duyệt lại ⇒ approval_key đổi ⇒ bản cũ hết hiện hành (vẫn giữ làm lịch sử).
-- Chạy lại file này an toàn (idempotent). CHẠY TRƯỚC KHI DEPLOY code (code tự tắt bản cứng khi bảng chưa có).

INSERT INTO storage.buckets (id, name, public)
VALUES ('approval-snapshots', 'approval-snapshots', false)
ON CONFLICT (id) DO UPDATE SET public = false;

CREATE TABLE IF NOT EXISTS public.approval_snapshots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  factory_id UUID NOT NULL REFERENCES public.factories(id),
  loai TEXT NOT NULL CHECK (loai IN (
    'dispatch', 'output_day', 'export_order', 'inventory_receipt', 'inventory_issue', 'inventory_transfer'
  )),
  -- uuid phiếu, hoặc ngày 'YYYY-MM-DD' (sản lượng ngày)
  nguon_id TEXT NOT NULL,
  ma_phieu TEXT,
  ngay DATE,
  approval_key TEXT NOT NULL CHECK (approval_key ~ '^[0-9a-f]{64}$'),
  -- [{kind:'ghi_so'|'duyet', ten, luc}] — snapshot người thao tác tại thời điểm lưu
  su_kien JSONB NOT NULL DEFAULT '[]'::jsonb,
  storage_path TEXT NOT NULL,
  file_name TEXT NOT NULL,
  sha256 TEXT NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  size_bytes BIGINT NOT NULL CHECK (size_bytes > 0),
  verify_token UUID,
  created_by UUID REFERENCES auth.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT approval_snapshots_path_unique UNIQUE (storage_path)
);

CREATE UNIQUE INDEX IF NOT EXISTS uniq_approval_snapshots_verify_token
  ON public.approval_snapshots (verify_token) WHERE verify_token IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_approval_snapshots_lookup
  ON public.approval_snapshots (factory_id, loai, nguon_id, created_at DESC);

ALTER TABLE public.approval_snapshots ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS approval_snapshots_select ON public.approval_snapshots;
CREATE POLICY approval_snapshots_select ON public.approval_snapshots
  FOR SELECT TO authenticated
  USING (factory_id = public.current_profile_factory_id());
-- Không có policy INSERT/UPDATE/DELETE: chỉ server (service role) ghi được.

CREATE OR REPLACE FUNCTION public.approval_snapshots_immutable()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Bản cứng phiếu đã duyệt là bất biến, không được sửa hoặc xóa.';
END;
$$;

DROP TRIGGER IF EXISTS trg_approval_snapshots_immutable ON public.approval_snapshots;
CREATE TRIGGER trg_approval_snapshots_immutable
  BEFORE UPDATE OR DELETE ON public.approval_snapshots
  FOR EACH ROW EXECUTE FUNCTION public.approval_snapshots_immutable();

-- Tên người duyệt đơn xuất (trước đây chỉ có approved_by uuid).
ALTER TABLE public.export_orders ADD COLUMN IF NOT EXISTS approved_by_name TEXT;
UPDATE public.export_orders eo
SET approved_by_name = COALESCE(NULLIF(p.full_name, ''), p.username)
FROM public.profiles p
WHERE eo.approved_by = p.id AND eo.approved_by_name IS NULL;

-- Kiểm chứng:
--   SELECT id, public FROM storage.buckets WHERE id = 'approval-snapshots';     -- public = false
--   SELECT policyname, cmd FROM pg_policies WHERE tablename = 'approval_snapshots';  -- 1 dòng SELECT
--   SELECT count(*) FROM export_orders WHERE approved_by IS NOT NULL AND approved_by_name IS NULL;  -- 0
