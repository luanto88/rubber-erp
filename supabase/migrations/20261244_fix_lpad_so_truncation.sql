-- ============================================================
-- 20261244 — Sửa số phiếu bị CẮT trong chuỗi do RPC tự dựng (vd "177/ĐNMVT" in thành "17/ĐNMVT").
-- ============================================================
-- Nguyên nhân: lpad(x, 2, '0') của Postgres CẮT chuỗi dài hơn 2 ký tự (lpad('177', 2, '0') = '17').
-- Từ số 100 trở đi, ghi chú phiếu kho "Đổi mã theo phiếu điều chỉnh …", nhật ký và câu báo lỗi ghi sai số.
-- Cách sửa: vá TẠI CHỖ mọi hàm public đang có mẫu lpad(<…so>::text, 2, '0') ⇒ lpad(…, greatest(2, length(…)), '0').
-- Thân hàm khác giữ nguyên (đọc pg_get_functiondef). Idempotent (chạy lại không còn mẫu ⇒ không làm gì).
-- ⚠️ Mọi CREATE OR REPLACE về sau chép từ các file cũ (20261008, 20261129, 20261237, 20261240, 20261243, 20261124,
-- 20261125) PHẢI sửa lpad như trên, nếu không lỗi quay lại.

DO $$
DECLARE
  f RECORD;
  v_def TEXT;
  v_new TEXT;
  n INT := 0;
BEGIN
  FOR f IN
    SELECT p.oid, p.proname
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid = p.pronamespace
    WHERE ns.nspname = 'public'
      AND p.prokind = 'f'
      AND p.prosrc ~ 'lpad\(\s*[A-Za-z_.]*so::text\s*,\s*2\s*,'
  LOOP
    v_def := pg_get_functiondef(f.oid);
    v_new := regexp_replace(
      v_def,
      'lpad\(\s*([A-Za-z_.]*so)::text\s*,\s*2\s*,',
      'lpad(\1::text, greatest(2, length(\1::text)),',
      'g'
    );
    IF v_new <> v_def THEN
      EXECUTE v_new;
      n := n + 1;
      RAISE NOTICE 'Đã vá lpad trong hàm %', f.proname;
    END IF;
  END LOOP;
  RAISE NOTICE 'Tổng số hàm đã vá: %', n;
END $$;

-- Sửa ghi chú 2 phiếu kho điều chỉnh tồn của phiếu 170/ĐNMVT (đã ghi nhầm "17/ĐNMVT").
UPDATE inventory_documents
SET notes = replace(notes, 'phiếu điều chỉnh 17/ĐNMVT (2026)', 'phiếu điều chỉnh 170/ĐNMVT (2026)')
WHERE document_code IN ('X-KA-041226/001', 'N-KA-041226/001')
  AND notes LIKE '%phiếu điều chỉnh 17/ĐNMVT (2026)%';
UPDATE purchase_receipts
SET ghi_chu = replace(ghi_chu, 'phiếu điều chỉnh 17/ĐNMVT (2026)', 'phiếu điều chỉnh 170/ĐNMVT (2026)')
WHERE document_code IN ('X-KA-041226/001', 'N-KA-041226/001')
  AND ghi_chu LIKE '%phiếu điều chỉnh 17/ĐNMVT (2026)%';

-- Kiểm: SELECT proname FROM pg_proc WHERE prosrc ~ 'lpad\(\s*[A-Za-z_.]*so::text\s*,\s*2\s*,';  -- phải rỗng
