-- Migration: 20261259_lot_prediction_carry_and_latex_fixes.sql
--
-- Khắc phục đồng bộ 3 lỗi trong luồng Dự đoán số lô (áp dụng cho NT, Thu mua, Gia công và Mủ nước):
--   1. create_lot_prediction_batch():
--      - Phân lập triệt để theo (factory_id, loai_csr, loai_banh, suffix, year) — đảm bảo không bỏ sót
--        lô dở dang thực sự còn kiện trống (trừ khi trang_thai = 'Hủy').
--      - Thêm tham số p_continue_lot_id (DEFAULT NULL) để cho phép người dùng chủ động nối tiếp lại
--        1 lô còn kiện trống cụ thể (kể cả lô từng bị đánh dấu 'abandoned' do bỏ qua trước đó).
--      - Khi nối tiếp 1 lô cũ hơn MAX(num) hiện tại, v_fresh_start_num luôn tính theo GREATEST(v_pending.num,
--        MAX(lots.num), MAX(lot_prediction_lots.num)) + 1 để tránh trùng UNIQUE(factory_id, ma_lo).
--   2. update_predicted_lot_kiens():
--      - Cho phép gán kiện vào Hồ Mủ nước (latex_tanks) đang ở trạng thái 'Đóng' (dự đoán trước khi cán),
--        khớp quy ước loadActiveProductionNgans().
--      - Đồng bộ lại carry_over_status chính xác theo kiện thực sự còn trống (kể cả khi real_lot_id IS NOT NULL).
--   3. transfer_predicted_kiens_ngan():
--      - Cho phép chuyển kiện dự kiến sang Hồ Mủ nước đang ở trạng thái 'Đóng'.
--   4. Backfill 1 lần (idempotent): sửa cờ carry_over_status cho các lô còn hiệu lực bị lệch trạng thái
--      ('none'/'continued') dù vẫn còn kiện chưa gán ngăn và chưa có bành thật.
--
-- Chạy tay trên Supabase SQL Editor. Idempotent.

-- ── 1. create_lot_prediction_batch ───────────────────────────────────────────────────────────
DROP FUNCTION IF EXISTS create_lot_prediction_batch(
  UUID, UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, INTEGER, TEXT, UUID,
  NUMERIC, TEXT, INTEGER, TEXT[], INTEGER, BOOLEAN, INTEGER
);

DROP FUNCTION IF EXISTS create_lot_prediction_batch(
  UUID, UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, INTEGER, TEXT, UUID,
  NUMERIC, TEXT, INTEGER, TEXT[], INTEGER, BOOLEAN, INTEGER, UUID
);

CREATE OR REPLACE FUNCTION create_lot_prediction_batch(
  p_factory_id              UUID,
  p_ngan_id                 UUID,
  p_day_chuyen              TEXT,
  p_loai_csr                TEXT,
  p_loai_banh               NUMERIC,
  p_boc                     TEXT,
  p_tham                    TEXT,
  p_suffix                  TEXT,
  p_year                    TEXT,
  p_kien_weight_kg          NUMERIC,
  p_existing_real_kg        NUMERIC,
  p_requested_lot_count     INTEGER,
  p_carry_resolution        TEXT,
  p_created_by              UUID,
  p_reserved_kg             NUMERIC DEFAULT 0,
  p_real_lot_ma_lo          TEXT DEFAULT NULL,
  p_real_lot_num            INTEGER DEFAULT NULL,
  p_real_unassignable_kien  TEXT[] DEFAULT NULL,
  p_requested_trailing_kien INTEGER DEFAULT NULL,
  p_closes_ngan             BOOLEAN DEFAULT false,
  p_override_start_num      INTEGER DEFAULT NULL,
  p_continue_lot_id         UUID DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ngan                RECORD;
  v_pending             RECORD;
  v_pending_found       BOOLEAN := false;
  v_bridge_needed       BOOLEAN := false;
  v_batch_id            UUID;
  v_cap_kg              NUMERIC;
  v_used_kg_predicted   NUMERIC;
  v_used_kg             NUMERIC;
  v_available_kg        NUMERIC;
  v_continue            BOOLEAN := false;
  v_next_num            INTEGER;
  v_max_series_num      INTEGER;
  v_fresh_start_num     INTEGER;
  v_remaining           INTEGER;
  v_lot_weight_kg       NUMERIC;
  v_n_max               INTEGER;
  v_n                   INTEGER;
  v_leftover_kg         NUMERIC;
  v_leftover_kien_count INTEGER;
  v_created_ids         UUID[] := '{}';
  v_new_id              UUID;
  v_ma_lo               TEXT;
  v_i                   INTEGER;
  v_all_assigned        BOOLEAN;
  v_unassignable        TEXT[];
  v_pending_unassign    TEXT[];
BEGIN
  SELECT * INTO v_ngan FROM ngans WHERE id = p_ngan_id AND factory_id = p_factory_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ngăn không tìm thấy hoặc không thuộc nhà máy này';
  END IF;

  v_cap_kg := COALESCE(v_ngan.tong_kho, 0) * 1.10;

  SELECT COALESCE(SUM(
    (CASE WHEN kien_a_ngan_id = p_ngan_id THEN kien_weight_kg ELSE 0 END) +
    (CASE WHEN kien_b_ngan_id = p_ngan_id THEN kien_weight_kg ELSE 0 END) +
    (CASE WHEN kien_c_ngan_id = p_ngan_id THEN kien_weight_kg ELSE 0 END) +
    (CASE WHEN kien_d_ngan_id = p_ngan_id THEN kien_weight_kg ELSE 0 END)
  ), 0) INTO v_used_kg_predicted
  FROM lot_prediction_lots
  WHERE factory_id = p_factory_id AND trang_thai = 'Dự kiến' AND real_lot_id IS NULL;

  v_used_kg := COALESCE(p_existing_real_kg, 0) + v_used_kg_predicted + COALESCE(p_reserved_kg, 0);
  v_available_kg := GREATEST(0, v_cap_kg - v_used_kg);

  -- Tìm lô carry-over còn kiện trống cùng series (loai_csr + loai_banh + suffix + year), loại lô Hủy.
  -- Nếu client chỉ định p_continue_lot_id cụ thể (vd nối lại lô từng bị bỏ qua), ưu tiên khoá đúng lô đó.
  IF p_continue_lot_id IS NOT NULL AND p_carry_resolution = 'continue' THEN
    SELECT * INTO v_pending
    FROM lot_prediction_lots p
    WHERE p.id = p_continue_lot_id
      AND p.factory_id = p_factory_id
      AND p.loai_csr = p_loai_csr
      AND p.loai_banh = p_loai_banh
      AND p.suffix = p_suffix
      AND p.year = p_year
      AND p.trang_thai <> 'Hủy'
      AND (
        (p.kien_a_ngan_id IS NULL AND NOT ('a' = ANY(SELECT lower(u) FROM unnest(COALESCE(p.unassignable_kien, '{}'::text[])) u))) OR
        (p.kien_b_ngan_id IS NULL AND NOT ('b' = ANY(SELECT lower(u) FROM unnest(COALESCE(p.unassignable_kien, '{}'::text[])) u))) OR
        (p.kien_c_ngan_id IS NULL AND NOT ('c' = ANY(SELECT lower(u) FROM unnest(COALESCE(p.unassignable_kien, '{}'::text[])) u))) OR
        (p.kien_d_ngan_id IS NULL AND NOT ('d' = ANY(SELECT lower(u) FROM unnest(COALESCE(p.unassignable_kien, '{}'::text[])) u)))
      )
    FOR UPDATE;
    v_pending_found := FOUND;
  END IF;

  IF NOT v_pending_found THEN
    SELECT * INTO v_pending
    FROM lot_prediction_lots p
    WHERE p.factory_id = p_factory_id
      AND p.loai_csr = p_loai_csr
      AND p.loai_banh = p_loai_banh
      AND p.suffix = p_suffix
      AND p.year = p_year
      AND p.trang_thai <> 'Hủy'
      AND p.carry_over_status <> 'abandoned'
      AND (
        (p.kien_a_ngan_id IS NULL AND NOT ('a' = ANY(SELECT lower(u) FROM unnest(COALESCE(p.unassignable_kien, '{}'::text[])) u))) OR
        (p.kien_b_ngan_id IS NULL AND NOT ('b' = ANY(SELECT lower(u) FROM unnest(COALESCE(p.unassignable_kien, '{}'::text[])) u))) OR
        (p.kien_c_ngan_id IS NULL AND NOT ('c' = ANY(SELECT lower(u) FROM unnest(COALESCE(p.unassignable_kien, '{}'::text[])) u))) OR
        (p.kien_d_ngan_id IS NULL AND NOT ('d' = ANY(SELECT lower(u) FROM unnest(COALESCE(p.unassignable_kien, '{}'::text[])) u)))
      )
    ORDER BY (CASE WHEN p.carry_over_status = 'pending' THEN 0 ELSE 1 END), p.num DESC, p.created_at DESC
    LIMIT 1
    FOR UPDATE;
    v_pending_found := FOUND;
  END IF;

  IF v_pending_found AND p_carry_resolution IS NULL THEN
    RAISE EXCEPTION 'CARRY_PENDING:%:%', v_pending.id, v_pending.ma_lo;
  END IF;

  -- Nếu không có carry-over dự đoán nào đang chờ, kiểm tra xem lô thật Dở dang (JS truyền vào) đã từng được bridge chưa
  IF NOT v_pending_found AND p_real_lot_ma_lo IS NOT NULL THEN
    PERFORM 1 FROM lot_prediction_lots
    WHERE factory_id = p_factory_id AND ma_lo = p_real_lot_ma_lo;
    IF NOT FOUND THEN
      v_bridge_needed := true;
    END IF;
  END IF;

  -- Tạo batch trước để có id tham chiếu cho các UPDATE/INSERT tiếp theo
  INSERT INTO lot_prediction_batches (
    factory_id, ngan_id, day_chuyen, loai_csr, loai_banh, boc, tham, suffix, year,
    requested_lot_count, suggested_lot_count, ngan_tong_kho_snapshot, ngan_used_kg_snapshot,
    carry_from_prediction_lot_id, closes_ngan, created_by
  ) VALUES (
    p_factory_id, p_ngan_id, p_day_chuyen, p_loai_csr, p_loai_banh, p_boc, p_tham, p_suffix, p_year,
    p_requested_lot_count, 0, COALESCE(v_ngan.tong_kho, 0), v_used_kg,
    CASE WHEN v_pending_found THEN v_pending.id ELSE NULL END, COALESCE(p_closes_ngan, false), p_created_by
  ) RETURNING id INTO v_batch_id;

  IF v_pending_found AND p_carry_resolution = 'skip' THEN
    UPDATE lot_prediction_lots
      SET carry_over_status = 'abandoned', last_batch_id = v_batch_id
      WHERE id = v_pending.id;
    v_pending_found := false;
  END IF;

  IF v_bridge_needed THEN
    v_unassignable := COALESCE(p_real_unassignable_kien, '{}');
    INSERT INTO lot_prediction_lots (
      factory_id, ma_lo, num, suffix, year, loai_csr, loai_banh, boc, tham,
      kien_weight_kg, origin_batch_id, last_batch_id, unassignable_kien,
      carry_over_status, trang_thai, created_by
    ) VALUES (
      p_factory_id, p_real_lot_ma_lo, p_real_lot_num, p_suffix, p_year, p_loai_csr, p_loai_banh, p_boc, p_tham,
      p_kien_weight_kg, v_batch_id, v_batch_id, v_unassignable,
      'pending', 'Dự kiến', p_created_by
    ) RETURNING id INTO v_new_id;
    SELECT * INTO v_pending FROM lot_prediction_lots WHERE id = v_new_id;
    v_pending_found := true;
  END IF;

  v_continue := v_pending_found AND (p_carry_resolution = 'continue' OR v_bridge_needed);

  SELECT GREATEST(
    COALESCE((SELECT MAX(num) FROM lots
      WHERE factory_id = p_factory_id AND loai_csr = p_loai_csr AND loai_banh = p_loai_banh AND suffix = p_suffix AND year = p_year), 0),
    COALESCE((SELECT MAX(num) FROM lot_prediction_lots
      WHERE factory_id = p_factory_id AND loai_csr = p_loai_csr AND loai_banh = p_loai_banh AND suffix = p_suffix AND year = p_year), 0)
  ) INTO v_max_series_num;

  IF v_continue THEN
    SELECT COALESCE(array_agg(lower(u)), '{}'::text[]) INTO v_pending_unassign
      FROM unnest(COALESCE(v_pending.unassignable_kien, '{}'::text[])) u;

    v_remaining := LEAST(
      (CASE WHEN v_pending.kien_a_ngan_id IS NULL AND NOT ('a' = ANY(v_pending_unassign)) THEN 1 ELSE 0 END) +
      (CASE WHEN v_pending.kien_b_ngan_id IS NULL AND NOT ('b' = ANY(v_pending_unassign)) THEN 1 ELSE 0 END) +
      (CASE WHEN v_pending.kien_c_ngan_id IS NULL AND NOT ('c' = ANY(v_pending_unassign)) THEN 1 ELSE 0 END) +
      (CASE WHEN v_pending.kien_d_ngan_id IS NULL AND NOT ('d' = ANY(v_pending_unassign)) THEN 1 ELSE 0 END),
      FLOOR(v_available_kg / v_pending.kien_weight_kg)::INTEGER
    );

    IF v_pending.kien_a_ngan_id IS NULL AND NOT ('a' = ANY(v_pending_unassign)) AND v_remaining > 0 THEN
      UPDATE lot_prediction_lots SET kien_a_ngan_id = p_ngan_id, kien_a_batch_id = v_batch_id WHERE id = v_pending.id;
      v_remaining := v_remaining - 1;
      v_available_kg := v_available_kg - v_pending.kien_weight_kg;
    END IF;
    IF v_pending.kien_b_ngan_id IS NULL AND NOT ('b' = ANY(v_pending_unassign)) AND v_remaining > 0 THEN
      UPDATE lot_prediction_lots SET kien_b_ngan_id = p_ngan_id, kien_b_batch_id = v_batch_id WHERE id = v_pending.id;
      v_remaining := v_remaining - 1;
      v_available_kg := v_available_kg - v_pending.kien_weight_kg;
    END IF;
    IF v_pending.kien_c_ngan_id IS NULL AND NOT ('c' = ANY(v_pending_unassign)) AND v_remaining > 0 THEN
      UPDATE lot_prediction_lots SET kien_c_ngan_id = p_ngan_id, kien_c_batch_id = v_batch_id WHERE id = v_pending.id;
      v_remaining := v_remaining - 1;
      v_available_kg := v_available_kg - v_pending.kien_weight_kg;
    END IF;
    IF v_pending.kien_d_ngan_id IS NULL AND NOT ('d' = ANY(v_pending_unassign)) AND v_remaining > 0 THEN
      UPDATE lot_prediction_lots SET kien_d_ngan_id = p_ngan_id, kien_d_batch_id = v_batch_id WHERE id = v_pending.id;
      v_remaining := v_remaining - 1;
      v_available_kg := v_available_kg - v_pending.kien_weight_kg;
    END IF;

    SELECT
      ((kien_a_ngan_id IS NOT NULL OR 'a' = ANY(v_pending_unassign)) AND
       (kien_b_ngan_id IS NOT NULL OR 'b' = ANY(v_pending_unassign)) AND
       (kien_c_ngan_id IS NOT NULL OR 'c' = ANY(v_pending_unassign)) AND
       (kien_d_ngan_id IS NOT NULL OR 'd' = ANY(v_pending_unassign)))
      INTO v_all_assigned
    FROM lot_prediction_lots WHERE id = v_pending.id;

    UPDATE lot_prediction_lots
      SET carry_over_status = CASE WHEN v_all_assigned THEN 'continued' ELSE 'pending' END,
          last_batch_id = v_batch_id
      WHERE id = v_pending.id;

    v_next_num := GREATEST(v_pending.num, v_max_series_num);
  ELSE
    IF p_override_start_num IS NOT NULL THEN
      v_ma_lo := CASE WHEN p_suffix = '' THEN p_override_start_num || '/' || p_year
                       ELSE p_override_start_num || p_suffix || '/' || p_year END;
      IF EXISTS (SELECT 1 FROM lots WHERE factory_id = p_factory_id AND ma_lo = v_ma_lo)
         OR EXISTS (
           SELECT 1 FROM lot_prediction_lots
           WHERE factory_id = p_factory_id AND ma_lo = v_ma_lo
         ) THEN
        RAISE EXCEPTION 'Số lô % đã tồn tại (trùng mã lô %), vui lòng chọn số khác.', p_override_start_num, v_ma_lo;
      END IF;
      v_next_num := p_override_start_num;
    ELSE
      v_next_num := v_max_series_num + 1;
    END IF;
  END IF;

  v_fresh_start_num := CASE WHEN v_continue THEN v_next_num + 1 ELSE v_next_num END;

  v_lot_weight_kg := 4 * p_kien_weight_kg;
  v_n_max := FLOOR(v_available_kg / v_lot_weight_kg)::INTEGER;
  v_n := LEAST(COALESCE(p_requested_lot_count, v_n_max), v_n_max);
  IF v_n < 0 THEN v_n := 0; END IF;

  v_i := 0;
  WHILE v_i < v_n LOOP
    v_ma_lo := CASE WHEN p_suffix = '' THEN (v_fresh_start_num + v_i) || '/' || p_year
                     ELSE (v_fresh_start_num + v_i) || p_suffix || '/' || p_year END;
    INSERT INTO lot_prediction_lots (
      factory_id, ma_lo, num, suffix, year, loai_csr, loai_banh, boc, tham,
      kien_weight_kg, origin_batch_id, last_batch_id,
      kien_a_ngan_id, kien_b_ngan_id, kien_c_ngan_id, kien_d_ngan_id,
      kien_a_batch_id, kien_b_batch_id, kien_c_batch_id, kien_d_batch_id,
      carry_over_status, trang_thai, created_by
    ) VALUES (
      p_factory_id, v_ma_lo, v_fresh_start_num + v_i, p_suffix, p_year, p_loai_csr, p_loai_banh, p_boc, p_tham,
      p_kien_weight_kg, v_batch_id, v_batch_id,
      p_ngan_id, p_ngan_id, p_ngan_id, p_ngan_id,
      v_batch_id, v_batch_id, v_batch_id, v_batch_id,
      'none', 'Dự kiến', p_created_by
    ) RETURNING id INTO v_new_id;
    v_created_ids := array_append(v_created_ids, v_new_id);
    v_i := v_i + 1;
  END LOOP;

  IF v_n = v_n_max OR p_requested_trailing_kien IS NOT NULL THEN
    v_leftover_kg := v_available_kg - v_n * v_lot_weight_kg;
    v_leftover_kien_count := LEAST(FLOOR(v_leftover_kg / p_kien_weight_kg)::INTEGER, 3);
    IF p_requested_trailing_kien IS NOT NULL THEN
      v_leftover_kien_count := LEAST(GREATEST(p_requested_trailing_kien, 0), v_leftover_kien_count);
    END IF;
    IF v_leftover_kien_count >= 1 THEN
      v_ma_lo := CASE WHEN p_suffix = '' THEN (v_fresh_start_num + v_n) || '/' || p_year
                       ELSE (v_fresh_start_num + v_n) || p_suffix || '/' || p_year END;
      INSERT INTO lot_prediction_lots (
        factory_id, ma_lo, num, suffix, year, loai_csr, loai_banh, boc, tham,
        kien_weight_kg, origin_batch_id, last_batch_id,
        kien_a_ngan_id, kien_b_ngan_id, kien_c_ngan_id, kien_d_ngan_id,
        kien_a_batch_id, kien_b_batch_id, kien_c_batch_id, kien_d_batch_id,
        carry_over_status, trang_thai, created_by
      ) VALUES (
        p_factory_id, v_ma_lo, v_fresh_start_num + v_n, p_suffix, p_year, p_loai_csr, p_loai_banh, p_boc, p_tham,
        p_kien_weight_kg, v_batch_id, v_batch_id,
        CASE WHEN v_leftover_kien_count >= 1 THEN p_ngan_id ELSE NULL END,
        CASE WHEN v_leftover_kien_count >= 2 THEN p_ngan_id ELSE NULL END,
        CASE WHEN v_leftover_kien_count >= 3 THEN p_ngan_id ELSE NULL END,
        NULL,
        CASE WHEN v_leftover_kien_count >= 1 THEN v_batch_id ELSE NULL END,
        CASE WHEN v_leftover_kien_count >= 2 THEN v_batch_id ELSE NULL END,
        CASE WHEN v_leftover_kien_count >= 3 THEN v_batch_id ELSE NULL END,
        NULL,
        'pending', 'Dự kiến', p_created_by
      ) RETURNING id INTO v_new_id;
      v_created_ids := array_append(v_created_ids, v_new_id);
    END IF;
  END IF;

  UPDATE lot_prediction_batches SET suggested_lot_count = v_n_max WHERE id = v_batch_id;

  RETURN jsonb_build_object(
    'batch_id', v_batch_id,
    'suggested_lot_count', v_n_max,
    'created_count', v_n,
    'next_num', v_fresh_start_num,
    'carry_continued', v_continue,
    'created_ids', to_jsonb(v_created_ids)
  );
END;
$$;

REVOKE ALL ON FUNCTION create_lot_prediction_batch(
  UUID, UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, INTEGER, TEXT, UUID,
  NUMERIC, TEXT, INTEGER, TEXT[], INTEGER, BOOLEAN, INTEGER, UUID
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION create_lot_prediction_batch(
  UUID, UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, INTEGER, TEXT, UUID,
  NUMERIC, TEXT, INTEGER, TEXT[], INTEGER, BOOLEAN, INTEGER, UUID
) TO service_role;

-- ── 2. update_predicted_lot_kiens (cho phép Hồ Mủ nước Đóng + đồng bộ carry_over_status) ────
CREATE OR REPLACE FUNCTION update_predicted_lot_kiens(
  p_factory_id   UUID,
  p_pred_id      UUID,
  p_assign       JSONB,
  p_actor_id     UUID,
  p_is_admin     BOOLEAN
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pred       RECORD;
  v_letter     TEXT;
  v_old        UUID;
  v_new        UUID;
  v_lot_id     UUID;
  v_real_banh  NUMERIC;
  v_real_a     NUMERIC := 0;
  v_real_b     NUMERIC := 0;
  v_real_c     NUMERIC := 0;
  v_real_d     NUMERIC := 0;
  v_drafts     INTEGER;
  v_ngan       RECORD;
  v_is_tank    BOOLEAN;
  v_targets    UUID[] := '{}';
  v_t          UUID;
  v_a UUID; v_b UUID; v_c UUID; v_d UUID;
  v_ba UUID; v_bb UUID; v_bc UUID; v_bd UUID;
  v_all_filled BOOLEAN;
  v_unassign   TEXT[];
BEGIN
  IF p_assign IS NULL OR jsonb_typeof(p_assign) <> 'object' THEN
    RAISE EXCEPTION 'Dữ liệu sửa không hợp lệ.';
  END IF;
  SELECT * INTO v_pred FROM lot_prediction_lots WHERE id = p_pred_id AND factory_id = p_factory_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy lô dự kiến.'; END IF;
  IF v_pred.trang_thai = 'Hủy' THEN RAISE EXCEPTION 'Lô % đã huỷ dự đoán.', v_pred.ma_lo; END IF;
  IF v_pred.trang_thai = 'Đã dùng' AND NOT COALESCE(p_is_admin, false) THEN
    RAISE EXCEPTION 'Lô % đã được dùng, chỉ admin mới được sửa.', v_pred.ma_lo;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext(p_factory_id::text || ':' || v_pred.ma_lo));

  v_a := v_pred.kien_a_ngan_id; v_b := v_pred.kien_b_ngan_id; v_c := v_pred.kien_c_ngan_id; v_d := v_pred.kien_d_ngan_id;
  v_ba := v_pred.kien_a_batch_id; v_bb := v_pred.kien_b_batch_id; v_bc := v_pred.kien_c_batch_id; v_bd := v_pred.kien_d_batch_id;
  SELECT COALESCE(array_agg(lower(u)), '{}'::text[]) INTO v_unassign
    FROM unnest(COALESCE(v_pred.unassignable_kien, '{}'::text[])) u;
  SELECT l.id INTO v_lot_id FROM lots l WHERE l.factory_id = p_factory_id AND l.ma_lo = v_pred.ma_lo LIMIT 1;

  FOR v_letter IN SELECT unnest(ARRAY['A', 'B', 'C', 'D']) LOOP
    CONTINUE WHEN NOT (p_assign ? v_letter);
    v_new := NULLIF(p_assign->>v_letter, '')::uuid;
    v_old := CASE v_letter WHEN 'A' THEN v_a WHEN 'B' THEN v_b WHEN 'C' THEN v_c ELSE v_d END;
    CONTINUE WHEN v_new IS NOT DISTINCT FROM v_old;

    IF lower(v_letter) = ANY (v_unassign) THEN
      RAISE EXCEPTION 'Kiện % lô % đã có sản lượng thật từ trước, không đổi ngăn được.', v_letter, v_pred.ma_lo;
    END IF;
    IF v_lot_id IS NOT NULL THEN
      SELECT COALESCE(SUM(CASE v_letter WHEN 'A' THEN ltx.kien_a WHEN 'B' THEN ltx.kien_b
        WHEN 'C' THEN ltx.kien_c WHEN 'D' THEN ltx.kien_d END), 0)
        INTO v_real_banh FROM lot_transactions ltx WHERE ltx.lot_id = v_lot_id;
      IF v_real_banh > 0 THEN
        RAISE EXCEPTION 'Kiện % lô % đã sản xuất % bành — không đổi ngăn được.', v_letter, v_pred.ma_lo, v_real_banh;
      END IF;
    END IF;
    SELECT COUNT(*) INTO v_drafts FROM product_confirm_drafts d
      WHERE d.factory_id = p_factory_id AND d.ma_lo = v_pred.ma_lo AND d.kien = v_letter;
    IF v_drafts > 0 THEN
      RAISE EXCEPTION 'Kiện % lô % đang có nháp chưa gửi — gửi / xoá nháp trước khi đổi ngăn.', v_letter, v_pred.ma_lo;
    END IF;

    IF v_new IS NOT NULL THEN
      SELECT id, ma_ngan, trang_thai INTO v_ngan FROM ngans WHERE id = v_new AND factory_id = p_factory_id FOR UPDATE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy ngăn mới của kiện %.', v_letter; END IF;
      v_is_tank := EXISTS (SELECT 1 FROM latex_tanks lt WHERE lt.ngan_id = v_new);
      IF v_ngan.trang_thai NOT IN ('Chờ sản xuất', 'Đang sản xuất')
         AND NOT (v_ngan.trang_thai = 'Đóng' AND v_is_tank) THEN
        RAISE EXCEPTION 'Ngăn % đang ở trạng thái "%", không nhận thành phẩm.', v_ngan.ma_ngan, v_ngan.trang_thai;
      END IF;
      IF NOT (v_new = ANY (v_targets)) THEN v_targets := array_append(v_targets, v_new); END IF;
    END IF;

    CASE v_letter
      WHEN 'A' THEN v_a := v_new; v_ba := CASE WHEN v_new IS NULL THEN NULL ELSE v_pred.origin_batch_id END;
      WHEN 'B' THEN v_b := v_new; v_bb := CASE WHEN v_new IS NULL THEN NULL ELSE v_pred.origin_batch_id END;
      WHEN 'C' THEN v_c := v_new; v_bc := CASE WHEN v_new IS NULL THEN NULL ELSE v_pred.origin_batch_id END;
      ELSE v_d := v_new; v_bd := CASE WHEN v_new IS NULL THEN NULL ELSE v_pred.origin_batch_id END;
    END CASE;

    IF v_new IS NOT NULL THEN
      INSERT INTO lot_prediction_ngan_changes
        (factory_id, prediction_lot_id, ma_lo, kien, old_ngan_id, new_ngan_id, actor_id, nguon)
      VALUES (p_factory_id, v_pred.id, v_pred.ma_lo, v_letter, v_old, v_new, p_actor_id, 'sua_lo');
    END IF;
  END LOOP;

  IF v_lot_id IS NOT NULL THEN
    SELECT COALESCE(SUM(kien_a), 0), COALESCE(SUM(kien_b), 0),
           COALESCE(SUM(kien_c), 0), COALESCE(SUM(kien_d), 0)
      INTO v_real_a, v_real_b, v_real_c, v_real_d
      FROM lot_transactions WHERE lot_id = v_lot_id;
  END IF;

  v_all_filled :=
    (v_a IS NOT NULL OR 'a' = ANY (v_unassign) OR v_real_a > 0) AND
    (v_b IS NOT NULL OR 'b' = ANY (v_unassign) OR v_real_b > 0) AND
    (v_c IS NOT NULL OR 'c' = ANY (v_unassign) OR v_real_c > 0) AND
    (v_d IS NOT NULL OR 'd' = ANY (v_unassign) OR v_real_d > 0);

  UPDATE lot_prediction_lots SET
    kien_a_ngan_id = v_a, kien_b_ngan_id = v_b, kien_c_ngan_id = v_c, kien_d_ngan_id = v_d,
    kien_a_batch_id = v_ba, kien_b_batch_id = v_bb, kien_c_batch_id = v_bc, kien_d_batch_id = v_bd,
    carry_over_status = CASE WHEN v_all_filled THEN 'none' ELSE 'pending' END
  WHERE id = v_pred.id;

  FOREACH v_t IN ARRAY v_targets LOOP
    PERFORM lot_prediction_assert_ngan_capacity(p_factory_id, v_t);
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION update_predicted_lot_kiens(UUID, UUID, JSONB, UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION update_predicted_lot_kiens(UUID, UUID, JSONB, UUID, BOOLEAN) TO service_role;

-- ── 3. transfer_predicted_kiens_ngan (cho phép chuyển sang Hồ Mủ nước Đóng) ─────────────────
CREATE OR REPLACE FUNCTION transfer_predicted_kiens_ngan(
  p_factory_id     UUID,
  p_source_ngan_id UUID,
  p_target_ngan_id UUID,
  p_items          JSONB,
  p_move_drafts    BOOLEAN,
  p_close_source   BOOLEAN,
  p_reason         TEXT,
  p_actor_id       UUID
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_group        UUID := gen_random_uuid();
  v_reason       TEXT := btrim(COALESCE(p_reason, ''));
  v_src          RECORD;
  v_tgt          RECORD;
  v_tgt_is_tank  BOOLEAN;
  v_item         JSONB;
  v_ma_lo        TEXT;
  v_kien         TEXT;
  v_pred         RECORD;
  v_plan         UUID;
  v_lot_id       UUID;
  v_real_banh    NUMERIC;
  v_draft_cnt    INTEGER;
  v_bad_drafts   INTEGER;
  v_key          TEXT;
  v_batch_id     UUID;
  v_batches      JSONB := '{}'::jsonb;
  v_day_chuyen   TEXT;
  v_moved        INTEGER := 0;
  v_moved_drafts INTEGER := 0;
  v_cnt          INTEGER;
  v_used         NUMERIC;
  v_seen         TEXT[] := '{}';
BEGIN
  IF v_reason = '' THEN
    RAISE EXCEPTION 'Nhập lý do chuyển ngăn.';
  END IF;
  IF p_source_ngan_id IS NULL OR p_target_ngan_id IS NULL OR p_source_ngan_id = p_target_ngan_id THEN
    RAISE EXCEPTION 'Ngăn nguồn và ngăn đích phải khác nhau.';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Chưa chọn kiện nào để chuyển.';
  END IF;

  PERFORM 1 FROM ngans WHERE id IN (p_source_ngan_id, p_target_ngan_id) AND factory_id = p_factory_id
    ORDER BY id FOR UPDATE;
  SELECT id, ma_ngan, loai_nl, trang_thai, COALESCE(tong_kho, 0) AS tong_kho INTO v_src
    FROM ngans WHERE id = p_source_ngan_id AND factory_id = p_factory_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy ngăn nguồn.'; END IF;
  SELECT id, ma_ngan, loai_nl, trang_thai, COALESCE(tong_kho, 0) AS tong_kho INTO v_tgt
    FROM ngans WHERE id = p_target_ngan_id AND factory_id = p_factory_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy ngăn đích.'; END IF;
  v_tgt_is_tank := EXISTS (SELECT 1 FROM latex_tanks lt WHERE lt.ngan_id = p_target_ngan_id);
  IF v_tgt.trang_thai NOT IN ('Chờ sản xuất', 'Đang sản xuất')
     AND NOT (v_tgt.trang_thai = 'Đóng' AND v_tgt_is_tank) THEN
    RAISE EXCEPTION 'Ngăn đích % đang ở trạng thái "%", không nhận thành phẩm.', v_tgt.ma_ngan, v_tgt.trang_thai;
  END IF;
  IF v_tgt.tong_kho <= 0 THEN
    RAISE EXCEPTION 'Ngăn đích % chưa có nguyên liệu.', v_tgt.ma_ngan;
  END IF;
  v_day_chuyen := lot_prediction_ngan_day_chuyen(v_src.loai_nl);
  IF lot_prediction_ngan_day_chuyen(v_tgt.loai_nl) <> v_day_chuyen THEN
    RAISE EXCEPTION 'Ngăn % (%) khác dây chuyền với ngăn % (%).', v_tgt.ma_ngan,
      lot_prediction_ngan_day_chuyen(v_tgt.loai_nl), v_src.ma_ngan, v_day_chuyen;
  END IF;

  FOR v_ma_lo IN SELECT DISTINCT btrim(e->>'ma_lo') FROM jsonb_array_elements(p_items) e ORDER BY 1 LOOP
    PERFORM pg_advisory_xact_lock(hashtext(p_factory_id::text || ':' || v_ma_lo));
  END LOOP;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_ma_lo := btrim(COALESCE(v_item->>'ma_lo', ''));
    v_kien := upper(btrim(COALESCE(v_item->>'kien', '')));
    IF v_ma_lo = '' OR v_kien NOT IN ('A', 'B', 'C', 'D') THEN
      RAISE EXCEPTION 'Dòng chuyển ngăn không hợp lệ (%).', v_item::text;
    END IF;
    IF (v_ma_lo || '|' || v_kien) = ANY (v_seen) THEN CONTINUE; END IF;
    v_seen := array_append(v_seen, v_ma_lo || '|' || v_kien);

    SELECT * INTO v_pred FROM lot_prediction_lots
      WHERE factory_id = p_factory_id AND ma_lo = v_ma_lo AND trang_thai <> 'Hủy'
      FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Lô % không có dự đoán còn hiệu lực.', v_ma_lo;
    END IF;
    v_plan := CASE v_kien
      WHEN 'A' THEN v_pred.kien_a_ngan_id WHEN 'B' THEN v_pred.kien_b_ngan_id
      WHEN 'C' THEN v_pred.kien_c_ngan_id WHEN 'D' THEN v_pred.kien_d_ngan_id END;
    IF v_plan IS DISTINCT FROM p_source_ngan_id THEN
      RAISE EXCEPTION 'Kiện % lô % hiện không thuộc ngăn % (vừa bị thay đổi) — tải lại danh sách.', v_kien, v_ma_lo, v_src.ma_ngan;
    END IF;
    IF lower(v_kien) = ANY (SELECT lower(x) FROM unnest(COALESCE(v_pred.unassignable_kien, '{}'::text[])) x) THEN
      RAISE EXCEPTION 'Kiện % lô % đã có sản lượng thật từ trước, không chuyển được.', v_kien, v_ma_lo;
    END IF;

    v_lot_id := NULL;
    SELECT l.id INTO v_lot_id FROM lots l WHERE l.factory_id = p_factory_id AND l.ma_lo = v_ma_lo LIMIT 1;
    IF v_lot_id IS NOT NULL THEN
      SELECT COALESCE(SUM(CASE v_kien WHEN 'A' THEN ltx.kien_a WHEN 'B' THEN ltx.kien_b
        WHEN 'C' THEN ltx.kien_c WHEN 'D' THEN ltx.kien_d END), 0)
        INTO v_real_banh FROM lot_transactions ltx WHERE ltx.lot_id = v_lot_id;
      IF v_real_banh > 0 THEN
        RAISE EXCEPTION 'Kiện % lô % đã sản xuất % bành ở ngăn % — một kiện không lấy từ 2 ngăn.', v_kien, v_ma_lo, v_real_banh, v_src.ma_ngan;
      END IF;
    END IF;

    SELECT COUNT(*), COUNT(*) FILTER (WHERE d.ngan_id IS DISTINCT FROM p_source_ngan_id)
      INTO v_draft_cnt, v_bad_drafts
      FROM product_confirm_drafts d
      WHERE d.factory_id = p_factory_id AND d.ma_lo = v_ma_lo AND d.kien = v_kien;
    IF v_draft_cnt > 0 AND NOT COALESCE(p_move_drafts, false) THEN
      RAISE EXCEPTION 'Kiện % lô % đang có nháp chưa gửi — gửi / xoá nháp trước, hoặc tick "Chuyển luôn nháp".', v_kien, v_ma_lo;
    END IF;
    IF v_bad_drafts > 0 THEN
      RAISE EXCEPTION 'Kiện % lô % có nháp ở ngăn khác ngăn % — xử lý nháp đó trước.', v_kien, v_ma_lo, v_src.ma_ngan;
    END IF;

    v_key := concat_ws('|', v_pred.loai_csr, v_pred.loai_banh::text, COALESCE(v_pred.suffix, ''), COALESCE(v_pred.year, ''),
      COALESCE(v_pred.boc, ''), COALESCE(v_pred.tham, ''));
    v_batch_id := NULLIF(v_batches->>v_key, '')::uuid;
    IF v_batch_id IS NULL THEN
      INSERT INTO lot_prediction_batches (
        factory_id, ngan_id, day_chuyen, loai_csr, loai_banh, boc, tham, suffix, year,
        requested_lot_count, suggested_lot_count, ngan_tong_kho_snapshot, ngan_used_kg_snapshot,
        status, closes_ngan, created_by, transfer_group_id, transfer_from_ngan_id, transfer_reason
      ) VALUES (
        p_factory_id, p_target_ngan_id, v_day_chuyen, v_pred.loai_csr, v_pred.loai_banh, v_pred.boc, v_pred.tham,
        COALESCE(v_pred.suffix, ''), COALESCE(v_pred.year, to_char(now(), 'YY')),
        NULL, 0, v_tgt.tong_kho, 0, 'active', false, p_actor_id, v_group, p_source_ngan_id, v_reason
      ) RETURNING id INTO v_batch_id;
      v_batches := v_batches || jsonb_build_object(v_key, v_batch_id::text);
    END IF;

    UPDATE lot_prediction_lots SET
      kien_a_ngan_id  = CASE WHEN v_kien = 'A' THEN p_target_ngan_id ELSE kien_a_ngan_id END,
      kien_b_ngan_id  = CASE WHEN v_kien = 'B' THEN p_target_ngan_id ELSE kien_b_ngan_id END,
      kien_c_ngan_id  = CASE WHEN v_kien = 'C' THEN p_target_ngan_id ELSE kien_c_ngan_id END,
      kien_d_ngan_id  = CASE WHEN v_kien = 'D' THEN p_target_ngan_id ELSE kien_d_ngan_id END,
      kien_a_batch_id = CASE WHEN v_kien = 'A' THEN v_batch_id ELSE kien_a_batch_id END,
      kien_b_batch_id = CASE WHEN v_kien = 'B' THEN v_batch_id ELSE kien_b_batch_id END,
      kien_c_batch_id = CASE WHEN v_kien = 'C' THEN v_batch_id ELSE kien_c_batch_id END,
      kien_d_batch_id = CASE WHEN v_kien = 'D' THEN v_batch_id ELSE kien_d_batch_id END
    WHERE id = v_pred.id;

    IF v_draft_cnt > 0 THEN
      UPDATE product_confirm_drafts SET ngan_id = p_target_ngan_id
        WHERE factory_id = p_factory_id AND ma_lo = v_ma_lo AND kien = v_kien;
      GET DIAGNOSTICS v_cnt = ROW_COUNT;
      v_moved_drafts := v_moved_drafts + v_cnt;
    END IF;

    INSERT INTO lot_prediction_ngan_changes
      (factory_id, prediction_lot_id, ma_lo, kien, old_ngan_id, new_ngan_id, draft_id, actor_id,
       transfer_group_id, reason, nguon)
    VALUES
      (p_factory_id, v_pred.id, v_ma_lo, v_kien, p_source_ngan_id, p_target_ngan_id, NULL, p_actor_id,
       v_group, v_reason, 'chuyen_ngan');
    v_moved := v_moved + 1;
  END LOOP;

  v_used := lot_prediction_assert_ngan_capacity(p_factory_id, p_target_ngan_id);

  UPDATE lot_prediction_batches b SET
    ngan_used_kg_snapshot = v_used,
    suggested_lot_count = (
      SELECT COUNT(DISTINCT p.id) FROM lot_prediction_lots p
      WHERE p.factory_id = p_factory_id
        AND b.id IN (p.kien_a_batch_id, p.kien_b_batch_id, p.kien_c_batch_id, p.kien_d_batch_id))
  WHERE b.transfer_group_id = v_group;

  IF COALESCE(p_close_source, false) THEN
    UPDATE lot_prediction_batches SET closes_ngan = true
      WHERE id = (SELECT id FROM lot_prediction_batches
                   WHERE factory_id = p_factory_id AND ngan_id = p_source_ngan_id AND transfer_group_id IS NULL
                   ORDER BY created_at DESC LIMIT 1);
  END IF;

  RETURN jsonb_build_object(
    'group_id', v_group,
    'moved', v_moved,
    'moved_drafts', v_moved_drafts,
    'target_used_kg', v_used,
    'target_tong_kho', v_tgt.tong_kho,
    'batch_ids', COALESCE((SELECT jsonb_agg(value) FROM jsonb_each_text(v_batches)), '[]'::jsonb)
  );
END;
$$;

REVOKE ALL ON FUNCTION transfer_predicted_kiens_ngan(UUID, UUID, UUID, JSONB, BOOLEAN, BOOLEAN, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION transfer_predicted_kiens_ngan(UUID, UUID, UUID, JSONB, BOOLEAN, BOOLEAN, TEXT, UUID) TO service_role;

-- ── 4. Backfill 1 lần: sửa cờ carry_over_status bị lệch cho lô còn kiện trống ───────────────
DO $$
BEGIN
  UPDATE lot_prediction_lots p
  SET carry_over_status = 'pending'
  WHERE p.trang_thai <> 'Hủy'
    AND p.carry_over_status IN ('none', 'continued')
    AND (
      (p.kien_a_ngan_id IS NULL AND NOT ('a' = ANY(SELECT lower(u) FROM unnest(COALESCE(p.unassignable_kien, '{}'::text[])) u))) OR
      (p.kien_b_ngan_id IS NULL AND NOT ('b' = ANY(SELECT lower(u) FROM unnest(COALESCE(p.unassignable_kien, '{}'::text[])) u))) OR
      (p.kien_c_ngan_id IS NULL AND NOT ('c' = ANY(SELECT lower(u) FROM unnest(COALESCE(p.unassignable_kien, '{}'::text[])) u))) OR
      (p.kien_d_ngan_id IS NULL AND NOT ('d' = ANY(SELECT lower(u) FROM unnest(COALESCE(p.unassignable_kien, '{}'::text[])) u)))
    );
END $$;
