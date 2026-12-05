-- ============================================================
-- Cấu hình tắt nhanh thông báo theo nhà máy (Telegram / Email / Chuông — tất cả & từng module).
-- Phục vụ kiểm thử (test app) mà không bắn tin rác vào nhóm Telegram, email cá nhân hay chuông in-app.
--
-- Lưu tại: factories.notification_settings (JSONB, mặc định '{}' = tất cả kênh ĐANG BẬT).
-- Cấu trúc JSON:
--   {
--     "mute_all": boolean,
--     "channels": { "telegram": boolean, "email": boolean, "bell": boolean },
--     "modules": {
--       "<module_key>": { "telegram": boolean, "email": boolean, "bell": boolean }
--     },
--     "updated_at": ISO string,
--     "updated_by_name": text
--   }
-- Quy ước: true = ĐANG TẮT (muted), false/không có = ĐANG BẬT.
--
-- Bảo vệ ở tầng DB cho kênh Chuông (`public.notifications`):
--   Trigger BEFORE INSERT kiểm tra `notification_bell_is_muted(...)`; nếu đang tắt → RETURN NULL
--   (âm thầm bỏ qua bản ghi, không ném lỗi, để các RPC attendance/dispatch/output vẫn hoàn thành bình thường).
--
-- Chạy thủ công trên Supabase SQL Editor. Idempotent.
-- ============================================================

ALTER TABLE public.factories
  ADD COLUMN IF NOT EXISTS notification_settings JSONB NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN public.factories.notification_settings IS
  'Cấu hình tắt nhanh thông báo (Telegram/Email/Chuông — toàn hệ thống hoặc theo từng module) phục vụ kiểm thử. Mặc định {} = bật tất cả.';

-- Hàm ánh xạ bản ghi notifications (doc_type, type, doc_id) -> module_key và kiểm tra chuông có đang tắt không.
CREATE OR REPLACE FUNCTION public.notification_bell_is_muted(
  p_factory_id UUID,
  p_doc_type TEXT,
  p_type TEXT,
  p_doc_id UUID DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cfg JSONB;
  v_mod TEXT := NULL;
  v_signing_modun TEXT := NULL;
BEGIN
  IF p_factory_id IS NULL THEN
    RETURN FALSE;
  END IF;

  SELECT f.notification_settings INTO v_cfg
  FROM public.factories f
  WHERE f.id = p_factory_id;

  IF v_cfg IS NULL OR v_cfg = '{}'::jsonb THEN
    RETURN FALSE;
  END IF;

  -- 1. Tắt tất cả mọi kênh
  IF COALESCE((v_cfg->>'mute_all')::boolean, FALSE) THEN
    RETURN TRUE;
  END IF;

  -- 2. Tắt toàn bộ kênh Chuông
  IF COALESCE((v_cfg->'channels'->>'bell')::boolean, FALSE) THEN
    RETURN TRUE;
  END IF;

  -- 3. Xác định module từ doc_type / type / yeu_cau_ky
  IF p_doc_type IN ('iso', 'iso_document', 'iso_form') THEN
    v_mod := 'iso';
  ELSIF p_doc_type = 'van_ban' THEN
    v_mod := 'documents';
  ELSIF p_doc_type = 'attendance_sheet' OR p_type LIKE 'diem_danh_%' THEN
    v_mod := 'attendance';
  ELSIF p_doc_type = 'dispatch_entry' OR p_type LIKE 'dieu_xe_%' THEN
    v_mod := 'dispatch';
  ELSIF p_doc_type = 'output_day' OR p_type LIKE 'san_luong_%' THEN
    v_mod := 'output';
  ELSIF p_doc_type = 'purchase_request' THEN
    v_mod := 'purchase';
  ELSIF p_doc_type = 'yeu_cau_ky' AND p_doc_id IS NOT NULL THEN
    SELECT y.modun INTO v_signing_modun
    FROM public.yeu_cau_ky y
    WHERE y.id = p_doc_id;

    IF v_signing_modun = 'inventory_report' THEN
      v_mod := 'inventory';
    ELSE
      v_mod := v_signing_modun;
    END IF;
  END IF;

  IF v_mod IS NOT NULL AND COALESCE((v_cfg->'modules'->v_mod->>'bell')::boolean, FALSE) THEN
    RETURN TRUE;
  END IF;

  RETURN FALSE;
END;
$$;

-- Trigger chặn ghi vào notifications khi kênh Chuông của nhà máy / module đang bị tắt.
CREATE OR REPLACE FUNCTION public.trg_notifications_respect_mute_fn()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF public.notification_bell_is_muted(NEW.factory_id, NEW.doc_type, NEW.type, NEW.doc_id) THEN
    RETURN NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notifications_respect_mute ON public.notifications;
CREATE TRIGGER trg_notifications_respect_mute
  BEFORE INSERT ON public.notifications
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_notifications_respect_mute_fn();

-- Kiểm chứng:
--   SELECT code, name, notification_settings FROM public.factories;
