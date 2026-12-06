-- ============================================================
-- 20261243 — Nguồn chi theo phòng ban cho vật tư mua ngoài / gia công (Bảo trì ↔ Đề nghị mua)
-- ============================================================
-- Người dùng chốt 2026-12-05:
--   * Nguồn chi = MÃ PHÒNG BAN (departments.code), mặc định 'NMCB' = Nhà máy (luồng cũ: ký số, nhập kho tạm).
--   * Phòng ban khác (PHK, KHXD…) chi trả: phiếu đề nghị riêng, KHÔNG ký số, KHÔNG PDF, KHÔNG nhập kho, trạng thái
--     Nháp → Hoàn tất; số phiếu dãy riêng mỗi phòng ban: NN/ĐNMVT-PHK, quay về 01 mỗi năm.
--   * Dữ liệu cũ = 'NMCB' (DEFAULT), không backfill.
-- Chạy tay TRƯỚC deploy (API đọc / ghi cột nguon_chi). Idempotent.

-- ── 1. Cột nguồn chi ─────────────────────────────────────────
ALTER TABLE maintenance_materials ADD COLUMN IF NOT EXISTS nguon_chi TEXT NOT NULL DEFAULT 'NMCB';
ALTER TABLE purchase_requests     ADD COLUMN IF NOT EXISTS nguon_chi TEXT NOT NULL DEFAULT 'NMCB';
COMMENT ON COLUMN maintenance_materials.nguon_chi IS
  'Mã phòng ban chi trả (departments.code). NMCB = Nhà máy (đề nghị ký số + kho tạm); khác = phòng ban chi trả (không qua kho).';
COMMENT ON COLUMN purchase_requests.nguon_chi IS
  'Mã phòng ban chi trả. NMCB = phiếu Nhà máy (ký số); khác = phiếu phòng ban (không ký, không nhập kho, Nháp → Hoàn tất).';
CREATE INDEX IF NOT EXISTS idx_purchase_requests_nguon_chi ON purchase_requests (factory_id, nguon_chi, ngay DESC);
CREATE INDEX IF NOT EXISTS idx_maintenance_materials_nguon_chi ON maintenance_materials (record_id, nguon_chi);

-- ── 2. Số phiếu: dãy riêng theo (nhà máy, nguồn chi, năm) ───
ALTER TABLE purchase_request_sequences ADD COLUMN IF NOT EXISTS nguon_chi TEXT NOT NULL DEFAULT 'NMCB';
ALTER TABLE purchase_request_sequences DROP CONSTRAINT IF EXISTS purchase_request_sequences_pkey;
ALTER TABLE purchase_request_sequences ADD CONSTRAINT purchase_request_sequences_pkey PRIMARY KEY (factory_id, nguon_chi, nam);

-- Bỏ MỌI ràng buộc UNIQUE đúng (factory_id, nam, so) — tên tự sinh có thể khác giữa các môi trường.
DO $$
DECLARE c RECORD;
BEGIN
  FOR c IN
    SELECT con.conname
    FROM pg_constraint con
    WHERE con.conrelid = 'public.purchase_requests'::regclass
      AND con.contype = 'u'
      AND (SELECT array_agg(att.attname::text ORDER BY att.attname)
             FROM unnest(con.conkey) k JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = k)
          = ARRAY['factory_id', 'nam', 'so']
  LOOP
    EXECUTE format('ALTER TABLE public.purchase_requests DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS uniq_purchase_requests_nguon_nam_so ON purchase_requests (factory_id, nguon_chi, nam, so);

CREATE OR REPLACE FUNCTION get_next_purchase_so_nguon(p_factory_id UUID, p_nam INTEGER, p_nguon TEXT)
RETURNS INTEGER
LANGUAGE plpgsql
AS $$
DECLARE
  v_next INTEGER;
  v_nguon TEXT := COALESCE(NULLIF(btrim(p_nguon), ''), 'NMCB');
BEGIN
  INSERT INTO purchase_request_sequences (factory_id, nguon_chi, nam, so_hien_tai)
  VALUES (p_factory_id, v_nguon, p_nam, 1)
  ON CONFLICT (factory_id, nguon_chi, nam)
  DO UPDATE SET so_hien_tai = purchase_request_sequences.so_hien_tai + 1, updated_at = now()
  RETURNING so_hien_tai INTO v_next;
  RETURN v_next;
END;
$$;
REVOKE EXECUTE ON FUNCTION get_next_purchase_so_nguon(UUID, INTEGER, TEXT) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION get_next_purchase_so_nguon(UUID, INTEGER, TEXT) TO service_role;

-- Bản cũ (code chưa deploy vẫn gọi) = dãy NMCB.
CREATE OR REPLACE FUNCTION get_next_purchase_so(p_factory_id UUID, p_nam INTEGER)
RETURNS INTEGER
LANGUAGE sql
AS $$ SELECT get_next_purchase_so_nguon(p_factory_id, p_nam, 'NMCB') $$;
REVOKE EXECUTE ON FUNCTION get_next_purchase_so(UUID, INTEGER) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION get_next_purchase_so(UUID, INTEGER) TO service_role;

-- ── 3. Tính lại trạng thái: bỏ qua phiếu phòng ban (chép 20261240, thêm 1 khối) ──
-- Mọi CREATE OR REPLACE purchase_recompute_request / purchase_allocate_line về sau chép từ file này.
CREATE OR REPLACE FUNCTION purchase_recompute_request(p_request_id UUID, p_reopen_closed BOOLEAN DEFAULT false)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_status TEXT;
  v_factory UUID;
  v_next TEXT;
  v_all_full BOOLEAN := true;
  v_any BOOLEAN := false;
  v_has_line BOOLEAN := false;
  v_nguon TEXT;
  r RECORD;
BEGIN
  SELECT trang_thai, factory_id, COALESCE(nguon_chi, 'NMCB') INTO v_status, v_factory, v_nguon FROM purchase_requests
  WHERE id = p_request_id AND loai = 'goc' FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  -- 20261243 — phiếu nguồn phòng ban (≠ NMCB): không nhập kho / không ký, trạng thái do người dùng chốt (Nháp → Hoàn tất).
  IF v_nguon <> 'NMCB' THEN RETURN v_status; END IF;

  -- Gom tổng received theo root_line_id (tránh ghi đè khi 1 dòng gốc đã tách thành nhiều dòng hiệu lực).
  UPDATE purchase_request_lines prl
  SET sl_da_mua = COALESCE(agg.tot, 0)
  FROM (
    SELECT root_line_id, SUM(received) AS tot
    FROM purchase_effective_lines(p_request_id)
    GROUP BY root_line_id
  ) agg
  WHERE prl.id = agg.root_line_id;

  FOR r IN SELECT * FROM purchase_effective_lines(p_request_id) LOOP
    v_has_line := true;
    IF r.received > 0 THEN v_any := true; END IF;
    IF r.received < r.so_luong THEN v_all_full := false; END IF;
  END LOOP;

  IF NOT v_has_line THEN RETURN v_status; END IF;

  IF v_status = 'dong' THEN
    IF p_reopen_closed AND NOT v_all_full THEN
      v_next := CASE WHEN v_any THEN 'dang_mua' ELSE 'da_duyet' END;
      UPDATE purchase_requests
      SET trang_thai = v_next, ly_do_dong = NULL, dong_boi = NULL, dong_luc = NULL, updated_at = now()
      WHERE id = p_request_id;
      INSERT INTO purchase_request_logs (request_id, factory_id, user_id, hanh_dong, noi_dung)
      VALUES (p_request_id, v_factory, NULL, 'mo_lai_sau_dieu_chinh',
              'Phiếu điều chỉnh tăng số lượng đã duyệt — mở lại phiếu đã đóng để mua tiếp');
      RETURN v_next;
    END IF;
    RETURN v_status;
  END IF;

  IF v_status NOT IN ('da_duyet', 'dang_mua', 'hoan_tat') THEN
    RETURN v_status;
  END IF;

  v_next := CASE WHEN v_all_full THEN 'hoan_tat' WHEN v_any THEN 'dang_mua' ELSE 'da_duyet' END;
  IF v_next <> v_status THEN
    UPDATE purchase_requests SET trang_thai = v_next, updated_at = now() WHERE id = p_request_id;
  END IF;
  RETURN v_next;
END;
$$;

REVOKE EXECUTE ON FUNCTION purchase_recompute_request(UUID, BOOLEAN) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION purchase_recompute_request(UUID, BOOLEAN) TO service_role;


-- ── 4. Phân bổ dòng đề nghị cho biên bản: chỉ cùng nguồn chi (chép 20261240) ──
CREATE OR REPLACE FUNCTION purchase_allocate_line(
  p_factory_id UUID,
  p_line_id    UUID,
  p_record_id  UUID,
  p_qty        NUMERIC,
  p_actor      UUID
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_line     RECORD;
  v_req      RECORD;
  v_rec      RECORD;
  v_eff      RECORD;
  v_is_dv    BOOLEAN;
  v_need     NUMERIC;
  v_other    NUMERIC;
  v_old      NUMERIC := 0;
  v_cap      NUMERIC;
  v_signing  BOOLEAN;
BEGIN
  IF p_qty IS NULL OR p_qty < 0 THEN
    RAISE EXCEPTION 'Số lượng phân bổ không hợp lệ';
  END IF;

  SELECT * INTO v_line FROM purchase_request_lines
   WHERE id = p_line_id AND factory_id = p_factory_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy dòng đề nghị'; END IF;
  IF v_line.maintenance_record_id IS NOT NULL THEN
    RAISE EXCEPTION 'Dòng này đã thuộc 1 biên bản từ lúc lập phiếu — không phân bổ thêm';
  END IF;

  SELECT * INTO v_req FROM purchase_requests WHERE id = v_line.request_id;
  IF v_req.loai <> 'goc' THEN
    RAISE EXCEPTION 'Chỉ phân bổ được dòng của phiếu đề nghị gốc';
  END IF;
  IF v_req.trang_thai NOT IN ('da_duyet', 'dang_mua', 'hoan_tat', 'dong') THEN
    RAISE EXCEPTION 'Phiếu %/ĐNMVT chưa được duyệt hoặc đã huỷ — chưa gắn được biên bản', lpad(v_req.so::text, greatest(2, length(v_req.so::text)), '0');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('purchase_alloc_record:' || p_record_id::text));

  SELECT id, ma_bb, trang_thai INTO v_rec FROM maintenance_records
   WHERE id = p_record_id AND factory_id = p_factory_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy biên bản'; END IF;
  IF v_rec.trang_thai IS DISTINCT FROM 'cho_duyet' THEN
    RAISE EXCEPTION 'Biên bản % đã duyệt hoặc đã huỷ — không đổi phân bổ được', v_rec.ma_bb;
  END IF;
  SELECT EXISTS (
    SELECT 1 FROM yeu_cau_ky y
     WHERE y.factory_id = p_factory_id AND y.modun = 'maintenance' AND y.ban_ghi_id = p_record_id
       AND y.trang_thai IN ('dang_luan_chuyen', 'hoan_tat')
  ) INTO v_signing;
  IF v_signing THEN
    RAISE EXCEPTION 'Biên bản % đang/đã gửi ký — huỷ yêu cầu ký trước khi đổi phân bổ', v_rec.ma_bb;
  END IF;

  SELECT so_luong INTO v_old FROM purchase_line_record_allocations
   WHERE line_id = p_line_id AND maintenance_record_id = p_record_id;
  v_old := COALESCE(v_old, 0);

  IF p_qty = 0 THEN
    DELETE FROM purchase_line_record_allocations
     WHERE line_id = p_line_id AND maintenance_record_id = p_record_id;
    IF v_old > 0 THEN
      INSERT INTO purchase_request_logs (request_id, factory_id, user_id, hanh_dong, noi_dung)
      VALUES (v_req.id, p_factory_id, p_actor, 'go_bien_ban',
              format('Gỡ phân bổ %s %s khỏi biên bản %s', v_old, COALESCE(v_line.item_name, ''), v_rec.ma_bb));
    END IF;
    RETURN jsonb_build_object('ok', true, 'so_luong_cu', v_old, 'so_luong_moi', 0, 'ma_bb', v_rec.ma_bb);
  END IF;

  SELECT * INTO v_eff
  FROM purchase_effective_lines(v_req.id) e
  WHERE e.root_line_id = p_line_id
  ORDER BY (
    EXISTS (
      SELECT 1 FROM maintenance_materials m
      WHERE m.record_id = p_record_id AND m.factory_id = p_factory_id
        AND m.inventory_item_id = e.item_id
        AND m.nguon IN ('ben_ngoai', 'gia_cong')
        AND COALESCE(m.nguon_chi, 'NMCB') = COALESCE(v_req.nguon_chi, 'NMCB')
    )
  ) DESC, e.effective_line_id
  LIMIT 1;
  IF NOT FOUND OR v_eff.item_id IS NULL THEN RAISE EXCEPTION 'Dòng đề nghị chưa có mã vật tư'; END IF;
  IF v_eff.pending_adjust THEN
    RAISE EXCEPTION 'Dòng đang có phiếu điều chỉnh chờ duyệt — đợi duyệt xong rồi phân bổ';
  END IF;

  SELECT COALESCE(la_dich_vu, false) INTO v_is_dv FROM inventory_items WHERE id = v_eff.item_id;

  SELECT COALESCE(SUM(m.so_luong), 0) INTO v_need FROM maintenance_materials m
   WHERE m.record_id = p_record_id AND m.factory_id = p_factory_id
     AND m.inventory_item_id = v_eff.item_id
     AND m.nguon = CASE WHEN v_is_dv THEN 'gia_cong' ELSE 'ben_ngoai' END
     AND COALESCE(m.nguon_chi, 'NMCB') = COALESCE(v_req.nguon_chi, 'NMCB');
  IF v_need <= 0 THEN
    RAISE EXCEPTION 'Biên bản % không có dòng % "%" cùng nguồn chi %', v_rec.ma_bb,
      CASE WHEN v_is_dv THEN 'Gia công ngoài' ELSE 'Mua ngoài' END, v_eff.item_name, COALESCE(v_req.nguon_chi, 'NMCB');
  END IF;

  SELECT COALESCE(SUM(a.so_luong), 0) INTO v_other
    FROM purchase_line_record_allocations a
    JOIN purchase_requests r ON r.id = a.request_id
   WHERE a.maintenance_record_id = p_record_id AND a.line_id <> p_line_id AND r.trang_thai <> 'huy'
     AND EXISTS (
       SELECT 1 FROM purchase_effective_lines(a.request_id) e2
        WHERE e2.root_line_id = a.line_id AND e2.item_id = v_eff.item_id
     );
  IF p_qty + v_other > v_need THEN
    RAISE EXCEPTION 'Biên bản % chỉ cần % % (đã phân bổ từ phiếu khác %) — không gắn % được',
      v_rec.ma_bb, v_need, COALESCE(v_eff.unit, ''), v_other, p_qty;
  END IF;

  v_cap := CASE WHEN v_req.trang_thai = 'dong' THEN v_eff.received ELSE v_eff.so_luong END;
  SELECT COALESCE(SUM(a.so_luong), 0) INTO v_other
    FROM purchase_line_record_allocations a
    JOIN maintenance_records mr ON mr.id = a.maintenance_record_id
   WHERE a.line_id = p_line_id AND a.maintenance_record_id <> p_record_id
     AND mr.trang_thai IS DISTINCT FROM 'huy';
  IF p_qty + v_other > v_cap THEN
    RAISE EXCEPTION 'Dòng "%" chỉ còn % % chưa phân bổ — không gắn % được',
      v_eff.item_name, GREATEST(v_cap - v_other, 0), COALESCE(v_eff.unit, ''), p_qty;
  END IF;

  INSERT INTO purchase_line_record_allocations (factory_id, request_id, line_id, maintenance_record_id, so_luong, created_by)
  VALUES (p_factory_id, v_req.id, p_line_id, p_record_id, p_qty, p_actor)
  ON CONFLICT (line_id, maintenance_record_id)
  DO UPDATE SET so_luong = EXCLUDED.so_luong, updated_at = now();

  INSERT INTO purchase_request_logs (request_id, factory_id, user_id, hanh_dong, noi_dung)
  VALUES (v_req.id, p_factory_id, p_actor, 'gan_bien_ban',
          CASE WHEN v_old > 0
            THEN format('Đổi phân bổ %s cho biên bản %s: %s → %s', COALESCE(v_eff.item_name, ''), v_rec.ma_bb, v_old, p_qty)
            ELSE format('Gắn %s %s cho biên bản %s', p_qty, COALESCE(v_eff.item_name, ''), v_rec.ma_bb)
          END);

  RETURN jsonb_build_object('ok', true, 'so_luong_cu', v_old, 'so_luong_moi', p_qty, 'ma_bb', v_rec.ma_bb);
END;
$$;

REVOKE EXECUTE ON FUNCTION purchase_allocate_line(UUID, UUID, UUID, NUMERIC, UUID) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION purchase_allocate_line(UUID, UUID, UUID, NUMERIC, UUID) TO service_role;


-- Kiểm chứng:
--   SELECT nguon_chi, count(*) FROM purchase_requests GROUP BY 1;
--   SELECT proname, pg_get_function_identity_arguments(oid) FROM pg_proc WHERE proname LIKE 'get_next_purchase_so%';
