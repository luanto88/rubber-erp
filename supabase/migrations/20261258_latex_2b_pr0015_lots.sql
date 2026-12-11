-- 2026-12-11 — Sửa sau test Bước 2B (lần 2):
-- 1) Tách riêng bảng tham khảo, lịch sử và gợi ý hồi quy cho PR0015 vs LP152 (cột chem_code IN ('LP152','PR0015'))
--    Seed ban đầu dữ liệu PR0015 = bản sao LP152 để người dùng chỉnh riêng về sau.
-- 2) Cập nhật latex_tank_issue_chemicals tự lấy expiry_date khớp lot_no tại kho KDD (hỗ trợ vật tư quản lý lô/hạn).
-- Chạy tay trên Supabase SQL Editor SAU 20261257, TRƯỚC deploy. Idempotent.

-- ─────────────────────────── 1. Tách chem_code ('LP152' | 'PR0015') ───────────────────────────
ALTER TABLE latex_lp152_reference ADD COLUMN IF NOT EXISTS chem_code TEXT NOT NULL DEFAULT 'LP152';
ALTER TABLE latex_lp152_reference DROP CONSTRAINT IF EXISTS latex_lp152_reference_chem_code_chk;
ALTER TABLE latex_lp152_reference ADD CONSTRAINT latex_lp152_reference_chem_code_chk
  CHECK (chem_code IN ('LP152', 'PR0015'));

-- Đổi UNIQUE cũ (factory_id, csr, nguon, mooney) → (factory_id, chem_code, csr, nguon, mooney)
ALTER TABLE latex_lp152_reference DROP CONSTRAINT IF EXISTS latex_lp152_reference_factory_id_csr_nguon_mooney_key;
DO $$ BEGIN
  ALTER TABLE latex_lp152_reference
    ADD CONSTRAINT latex_lp152_reference_factory_chem_csr_nguon_mooney_key
    UNIQUE (factory_id, chem_code, csr, nguon, mooney);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE INDEX IF NOT EXISTS idx_latex_lp152_ref_chem_lookup
  ON latex_lp152_reference (factory_id, chem_code, csr, nguon, mooney);

-- Seed dữ liệu ban đầu cho PR0015 bằng dữ liệu LP152 hiện có (người dùng sẽ sửa riêng sau)
INSERT INTO latex_lp152_reference (factory_id, chem_code, csr, nguon, mooney, lp152_g_per_tan, ghi_chu)
SELECT factory_id, 'PR0015', csr, nguon, mooney, lp152_g_per_tan,
       REPLACE(COALESCE(ghi_chu, 'Seed ban đầu từ LP152'), 'Seed bảng chuẩn', 'Seed PR0015 từ')
FROM latex_lp152_reference
WHERE chem_code = 'LP152'
ON CONFLICT (factory_id, chem_code, csr, nguon, mooney) DO NOTHING;

ALTER TABLE latex_tank_lp152 ADD COLUMN IF NOT EXISTS chem_code TEXT NOT NULL DEFAULT 'LP152';
ALTER TABLE latex_tank_lp152 DROP CONSTRAINT IF EXISTS latex_tank_lp152_chem_code_chk;
ALTER TABLE latex_tank_lp152 ADD CONSTRAINT latex_tank_lp152_chem_code_chk
  CHECK (chem_code IN ('LP152', 'PR0015'));

-- ─────────────────────────── 2. Cập nhật RPC lưu & gợi ý theo chem_code ───────────────────────────
CREATE OR REPLACE FUNCTION latex_vis_chem_code(p_code TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN upper(btrim(COALESCE(p_code, ''))) LIKE 'PR0015%' THEN 'PR0015'
    ELSE 'LP152'
  END
$$;

DROP FUNCTION IF EXISTS latex_tank_lp152_save(UUID, NUMERIC);

CREATE OR REPLACE FUNCTION latex_tank_lp152_save(
  p_tank_id   UUID,
  p_lp152     NUMERIC,
  p_chem_code TEXT DEFAULT 'LP152'
)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_factory UUID := public.current_profile_factory_id();
  v_tank    latex_tanks%ROWTYPE;
  v_chem    TEXT := public.latex_vis_chem_code(p_chem_code);
BEGIN
  IF auth.uid() IS NULL OR v_factory IS NULL THEN RAISE EXCEPTION 'Phiên đăng nhập không hợp lệ.'; END IF;
  IF NOT latex_can_lp152() THEN RAISE EXCEPTION 'Bạn không có quyền nhập hóa chất ổn định độ nhớt.'; END IF;
  SELECT * INTO v_tank FROM latex_tanks WHERE id = p_tank_id AND factory_id = v_factory;
  IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy hồ.'; END IF;
  IF p_lp152 IS NULL THEN
    DELETE FROM latex_tank_lp152 WHERE tank_id = p_tank_id;
    RETURN;
  END IF;
  IF p_lp152 < 0 THEN RAISE EXCEPTION 'Liều dùng không được âm.'; END IF;
  INSERT INTO latex_tank_lp152 (tank_id, factory_id, chem_code, mooney, lp152_g_per_tan, updated_by, updated_at)
  VALUES (p_tank_id, v_factory, v_chem, v_tank.mooney_test_nhanh, p_lp152, auth.uid(), now())
  ON CONFLICT (tank_id) DO UPDATE SET
    chem_code = EXCLUDED.chem_code,
    mooney = EXCLUDED.mooney,
    lp152_g_per_tan = EXCLUDED.lp152_g_per_tan,
    updated_by = EXCLUDED.updated_by,
    updated_at = now();
END;
$$;

DROP FUNCTION IF EXISTS latex_lp152_suggest(TEXT, TEXT, NUMERIC, UUID);

CREATE OR REPLACE FUNCTION latex_lp152_suggest(
  p_csr          TEXT,
  p_nguon        TEXT,
  p_mooney       NUMERIC,
  p_exclude_tank UUID DEFAULT NULL,
  p_chem_code    TEXT DEFAULT 'LP152'
)
RETURNS TABLE (
  lp152_g_per_tan NUMERIC,
  mooney          NUMERIC,
  ma_ho           TEXT,
  ngay_danh_dong  DATE,
  nguon_goi_y     TEXT,
  r2              NUMERIC
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_fid   UUID := public.current_profile_factory_id();
  v_csr   TEXT := public.latex_lp152_csr_code(p_csr);
  v_nguon TEXT := public.latex_lp152_nguon_code(p_nguon);
  v_chem  TEXT := public.latex_vis_chem_code(p_chem_code);
  v_cnt   INTEGER;
  v_slope DOUBLE PRECISION;
  v_inter DOUBLE PRECISION;
  v_r2    DOUBLE PRECISION;
BEGIN
  IF v_fid IS NULL OR NOT public.latex_can_lp152() OR v_csr IS NULL OR p_mooney IS NULL THEN
    RETURN;
  END IF;

  -- 1) Lịch sử thực tế: cùng hóa chất + CSR + nguồn + đúng Mooney
  RETURN QUERY
  SELECT l.lp152_g_per_tan, l.mooney, t.ma_ho, t.ngay_danh_dong, 'lich_su'::TEXT, NULL::NUMERIC
  FROM latex_tank_lp152 l
  JOIN latex_tanks t ON t.id = l.tank_id
  WHERE l.factory_id = v_fid
    AND l.chem_code = v_chem
    AND l.tank_id IS DISTINCT FROM p_exclude_tank
    AND l.mooney = p_mooney
    AND public.latex_lp152_csr_code(t.csr_du_kien) = v_csr
    AND public.latex_lp152_nguon_code(t.nguon_goc) = v_nguon
  ORDER BY t.ngay_danh_dong DESC, l.updated_at DESC
  LIMIT 1;
  IF FOUND THEN RETURN; END IF;

  -- 2) Bảng tham khảo: cùng hóa chất + CSR + nguồn + đúng Mooney
  RETURN QUERY
  SELECT r.lp152_g_per_tan, r.mooney, ('Bảng chuẩn ' || v_chem || ' ' || r.csr || ' ' || r.nguon)::TEXT, NULL::DATE, 'tham_khao'::TEXT, NULL::NUMERIC
  FROM latex_lp152_reference r
  WHERE r.factory_id = v_fid
    AND r.chem_code = v_chem
    AND r.csr = v_csr
    AND r.nguon = v_nguon
    AND r.mooney = p_mooney
  LIMIT 1;
  IF FOUND THEN RETURN; END IF;

  -- 3) Hồi quy tuyến tính trên (lịch sử ∪ tham khảo) cùng chem_code, giữ điểm 0, >= 3 điểm
  WITH pts AS (
    SELECT l.mooney::DOUBLE PRECISION AS x, l.lp152_g_per_tan::DOUBLE PRECISION AS y
    FROM latex_tank_lp152 l
    JOIN latex_tanks t ON t.id = l.tank_id
    WHERE l.factory_id = v_fid
      AND l.chem_code = v_chem
      AND l.tank_id IS DISTINCT FROM p_exclude_tank
      AND l.mooney IS NOT NULL
      AND public.latex_lp152_csr_code(t.csr_du_kien) = v_csr
      AND public.latex_lp152_nguon_code(t.nguon_goc) = v_nguon
    UNION ALL
    SELECT r.mooney::DOUBLE PRECISION AS x, r.lp152_g_per_tan::DOUBLE PRECISION AS y
    FROM latex_lp152_reference r
    WHERE r.factory_id = v_fid
      AND r.chem_code = v_chem
      AND r.csr = v_csr
      AND r.nguon = v_nguon
  )
  SELECT COUNT(*)::INTEGER, regr_slope(y, x), regr_intercept(y, x), regr_r2(y, x)
  INTO v_cnt, v_slope, v_inter, v_r2
  FROM pts;

  IF v_cnt >= 3 AND v_slope IS NOT NULL AND v_inter IS NOT NULL THEN
    RETURN QUERY
    SELECT GREATEST(0::NUMERIC, ROUND((v_inter + v_slope * p_mooney::DOUBLE PRECISION)::NUMERIC, 1)),
           p_mooney,
           ('Hồi quy ' || v_chem || ' ' || v_csr || ' ' || v_nguon || ' (' || v_cnt || ' điểm)')::TEXT,
           NULL::DATE,
           'hoi_quy'::TEXT,
           CASE WHEN v_r2 IS NOT NULL THEN ROUND(v_r2::NUMERIC, 4) ELSE NULL::NUMERIC END;
    RETURN;
  END IF;

  -- 4) Fallback: Mooney gần nhất trong (lịch sử ∪ tham khảo) cùng chem_code + CSR + nguồn
  RETURN QUERY
  WITH all_rows AS (
    SELECT l.lp152_g_per_tan, l.mooney, t.ma_ho, t.ngay_danh_dong, 1 AS prio, l.updated_at AS ts
    FROM latex_tank_lp152 l
    JOIN latex_tanks t ON t.id = l.tank_id
    WHERE l.factory_id = v_fid
      AND l.chem_code = v_chem
      AND l.tank_id IS DISTINCT FROM p_exclude_tank
      AND l.mooney IS NOT NULL
      AND public.latex_lp152_csr_code(t.csr_du_kien) = v_csr
      AND public.latex_lp152_nguon_code(t.nguon_goc) = v_nguon
    UNION ALL
    SELECT r.lp152_g_per_tan, r.mooney, ('Bảng chuẩn ' || v_chem || ' ' || r.csr || ' ' || r.nguon)::TEXT, NULL::DATE, 2 AS prio, r.updated_at AS ts
    FROM latex_lp152_reference r
    WHERE r.factory_id = v_fid
      AND r.chem_code = v_chem
      AND r.csr = v_csr
      AND r.nguon = v_nguon
  )
  SELECT a.lp152_g_per_tan, a.mooney, a.ma_ho, a.ngay_danh_dong, 'gan_nhat'::TEXT, NULL::NUMERIC
  FROM all_rows a
  ORDER BY abs(a.mooney - p_mooney), a.prio ASC, a.ngay_danh_dong DESC NULLS LAST, a.ts DESC
  LIMIT 1;
END;
$$;

-- ─────────────────────────── 3. Cập nhật latex_tank_issue_chemicals: tự gắn expiry_date theo lô KDD ───────────────────────────
CREATE OR REPLACE FUNCTION public.latex_tank_issue_chemicals(
  p_factory_id UUID,
  p_tank_id    UUID,
  p_actor_id   UUID,
  p_actor_name TEXT,
  p_lines      JSONB
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tank       latex_tanks%ROWTYPE;
  v_wh_id      UUID;
  v_wh         RECORD;
  v_old_doc_id UUID;
  v_old_status TEXT;
  v_doc_code   TEXT;
  v_doc_id     UUID;
  v_line       JSONB;
  v_slot       TEXT;
  v_item_id    UUID;
  v_su_dung    NUMERIC;
  v_do_ho      NUMERIC;
  v_cap_xe     NUMERIC;
  v_c_pct      NUMERIC;
  v_lo_hc      TEXT;
  v_pos_count  INTEGER := 0;
  v_idx        INTEGER := 0;
  v_req        RECORD;
  v_on_hand    NUMERIC;
  v_item       RECORD;
  v_slot_label TEXT;
  v_expiry     DATE;
BEGIN
  SELECT * INTO v_tank FROM latex_tanks WHERE id = p_tank_id AND factory_id = p_factory_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy hồ để ghi nhận hóa chất.'; END IF;

  v_old_doc_id := v_tank.chem_issue_doc_id;
  IF v_old_doc_id IS NOT NULL THEN
    SELECT status INTO v_old_status FROM inventory_documents WHERE id = v_old_doc_id AND factory_id = p_factory_id;
    IF v_old_status = 'posted' THEN
      PERFORM public.inventory_cancel_document_core(
        p_factory_id, v_old_doc_id, p_actor_id, 'Cập nhật hóa chất hồ ' || v_tank.ma_ho
      );
    END IF;
  END IF;

  DELETE FROM latex_tank_chemicals WHERE tank_id = p_tank_id;

  FOR v_line IN SELECT * FROM jsonb_array_elements(COALESCE(p_lines, '[]'::jsonb)) LOOP
    v_slot := btrim(COALESCE(v_line->>'slot_code', ''));
    v_item_id := NULLIF(v_line->>'item_id', '')::uuid;
    v_su_dung := COALESCE(NULLIF(v_line->>'su_dung_kg', '')::numeric, 0);
    v_do_ho := COALESCE(NULLIF(v_line->>'do_ho_kg', '')::numeric, 0);
    v_cap_xe := COALESCE(NULLIF(v_line->>'cap_xe_kg', '')::numeric, 0);
    v_c_pct := NULLIF(v_line->>'c_pct', '')::numeric;
    v_lo_hc := NULLIF(btrim(COALESCE(v_line->>'lo_hc', '')), '');

    IF v_su_dung <= 0 THEN CONTINUE; END IF;
    IF v_item_id IS NULL THEN
      RAISE EXCEPTION 'Khe hóa chất % chưa gắn mã vật tư trong Kho — kiểm tra Cài đặt → Dây chuyền Mủ nước.', v_slot;
    END IF;

    v_idx := v_idx + 1;
    v_pos_count := v_pos_count + 1;
    INSERT INTO latex_tank_chemicals (
      factory_id, tank_id, slot_code, item_id, c_pct, su_dung_kg, do_ho_kg, cap_xe_kg, lo_hc, sort_order, updated_by, updated_at
    ) VALUES (
      p_factory_id, p_tank_id, v_slot, v_item_id, v_c_pct, ROUND(v_su_dung, 3), ROUND(v_do_ho, 3), ROUND(v_cap_xe, 3), v_lo_hc, v_idx, p_actor_id, now()
    );
  END LOOP;

  IF v_pos_count = 0 THEN
    UPDATE latex_tanks SET chem_issue_doc_id = NULL, updated_at = now() WHERE id = p_tank_id;
    RETURN NULL;
  END IF;

  SELECT chem_warehouse_id INTO v_wh_id FROM latex_chemical_config WHERE factory_id = p_factory_id;
  IF v_wh_id IS NULL THEN
    RAISE EXCEPTION 'Chưa chọn kho tổ đánh đông (KDD) trong Cài đặt → Dây chuyền Mủ nước → Hóa chất tổ đánh đông.';
  END IF;
  SELECT id, code, name INTO v_wh FROM inventory_warehouses WHERE id = v_wh_id AND factory_id = p_factory_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Kho tổ đánh đông đã cấu hình không tồn tại.';
  END IF;

  FOR v_req IN
    SELECT tc.item_id, SUM(tc.su_dung_kg) AS need_kg
    FROM latex_tank_chemicals tc
    WHERE tc.tank_id = p_tank_id
    GROUP BY tc.item_id
  LOOP
    SELECT id, code, name, unit INTO v_item FROM inventory_items WHERE id = v_req.item_id AND factory_id = p_factory_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy mã vật tư hóa chất trong danh mục Kho.'; END IF;
    SELECT COALESCE(on_hand, 0) INTO v_on_hand
    FROM inventory_stock_balances
    WHERE factory_id = p_factory_id AND warehouse_id = v_wh.id AND item_id = v_item.id;
    v_on_hand := COALESCE(v_on_hand, 0);
    IF v_req.need_kg > v_on_hand + 0.0001 THEN
      RAISE EXCEPTION '"%" (%) chỉ còn % % tại kho % (cần % %) — lập phiếu chuyển kho từ Kho B.',
        v_item.name, v_item.code, ROUND(v_on_hand, 3), v_item.unit, v_wh.code, ROUND(v_req.need_kg, 3), v_item.unit;
    END IF;
  END LOOP;

  v_doc_code := 'X-HO-' || v_tank.ma_ho || '-' || to_char(v_tank.ngay_danh_dong, 'DDMMYY');
  SELECT id INTO v_doc_id FROM inventory_documents WHERE factory_id = p_factory_id AND document_code = v_doc_code LIMIT 1;

  IF v_doc_id IS NOT NULL THEN
    SELECT status INTO v_old_status FROM inventory_documents WHERE id = v_doc_id;
    IF v_old_status = 'posted' THEN
      PERFORM public.inventory_cancel_document_core(
        p_factory_id, v_doc_id, p_actor_id, 'Làm mới phiếu xuất hồ ' || v_tank.ma_ho
      );
    END IF;
    DELETE FROM inventory_document_lines WHERE document_id = v_doc_id;
    UPDATE inventory_documents SET
      document_date = v_tank.ngay_danh_dong,
      source_warehouse_id = v_wh.id,
      target_warehouse_id = NULL,
      source_name = v_wh.name,
      recipient_name = 'Hồ ' || v_tank.ma_ho,
      requester_name = COALESCE(NULLIF(btrim(p_actor_name), ''), 'Tổ đánh đông'),
      created_by = p_actor_id,
      status = 'draft',
      cancelled_at = NULL,
      cancelled_by = NULL,
      cancel_reason = NULL,
      notes = 'Xuất hóa chất tổ đánh đông cho hồ ' || v_tank.ma_ho || ' ngày ' || to_char(v_tank.ngay_danh_dong, 'DD/MM/YYYY')
    WHERE id = v_doc_id;
  ELSE
    INSERT INTO inventory_documents (
      factory_id, document_type, document_code, document_date,
      source_warehouse_id, target_warehouse_id, source_name, recipient_name,
      requester_name, created_by, status, notes
    ) VALUES (
      p_factory_id, 'export', v_doc_code, v_tank.ngay_danh_dong,
      v_wh.id, NULL, v_wh.name, 'Hồ ' || v_tank.ma_ho,
      COALESCE(NULLIF(btrim(p_actor_name), ''), 'Tổ đánh đông'), p_actor_id, 'draft',
      'Xuất hóa chất tổ đánh đông cho hồ ' || v_tank.ma_ho || ' ngày ' || to_char(v_tank.ngay_danh_dong, 'DD/MM/YYYY')
    ) RETURNING id INTO v_doc_id;
  END IF;

  FOR v_req IN
    SELECT tc.*, i.code AS item_code, i.name AS item_name, i.unit AS item_unit, i.specification AS item_spec
    FROM latex_tank_chemicals tc
    JOIN inventory_items i ON i.id = tc.item_id
    WHERE tc.tank_id = p_tank_id
    ORDER BY tc.sort_order
  LOOP
    SELECT label INTO v_slot_label FROM latex_chemical_slots WHERE factory_id = p_factory_id AND slot_code = v_req.slot_code LIMIT 1;
    v_expiry := NULL;
    IF v_req.lo_hc IS NOT NULL THEN
      SELECT expiry_date INTO v_expiry
      FROM inventory_lot_balances
      WHERE factory_id = p_factory_id AND warehouse_id = v_wh.id AND item_id = v_req.item_id
        AND lot_no = v_req.lo_hc AND on_hand > 0
      ORDER BY expiry_date ASC NULLS LAST
      LIMIT 1;
    END IF;
    INSERT INTO inventory_document_lines (
      document_id, factory_id, item_id, item_code, item_name, unit, specification,
      quantity, lot_no, expiry_date, location_code, line_notes, image_urls
    ) VALUES (
      v_doc_id, p_factory_id, v_req.item_id, v_req.item_code, v_req.item_name, v_req.item_unit, v_req.item_spec,
      v_req.su_dung_kg, v_req.lo_hc, v_expiry, v_wh.code,
      COALESCE(v_slot_label, v_req.slot_code) || CASE WHEN v_req.c_pct IS NOT NULL THEN ' (' || v_req.c_pct || '%)' ELSE '' END,
      '{}'::text[]
    );
  END LOOP;

  PERFORM public.inventory_post_export_document(p_factory_id, v_doc_id, p_actor_id);

  UPDATE latex_tanks SET chem_issue_doc_id = v_doc_id, updated_at = now() WHERE id = p_tank_id;
  UPDATE latex_tank_chemicals SET issue_doc_id = v_doc_id WHERE tank_id = p_tank_id;
  RETURN v_doc_id;
END;
$$;

REVOKE ALL ON FUNCTION latex_vis_chem_code(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION latex_vis_chem_code(TEXT) TO authenticated;
REVOKE ALL ON FUNCTION latex_tank_lp152_save(UUID, NUMERIC, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION latex_tank_lp152_save(UUID, NUMERIC, TEXT) TO authenticated;
REVOKE ALL ON FUNCTION latex_lp152_suggest(TEXT, TEXT, NUMERIC, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION latex_lp152_suggest(TEXT, TEXT, NUMERIC, UUID, TEXT) TO authenticated;
REVOKE ALL ON FUNCTION public.latex_tank_issue_chemicals(UUID, UUID, UUID, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.latex_tank_issue_chemicals(UUID, UUID, UUID, TEXT, JSONB) TO service_role;
