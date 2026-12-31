-- =============================================================================
-- Migration 20261293: Chuẩn hóa đệm 2 chữ số cho mã lô (01..09) trong dự đoán số lô
-- =============================================================================
-- Yêu cầu nghiệp vụ:
--   - Mọi lô mới (dự đoán & nhập tay) định dạng số lô tối thiểu 2 chữ số:
--       1 + "cs" + "27" -> "01cs/27"
--       9 + ""   + "27" -> "09/27"
--      10 + "cs" + "27" -> "10cs/27"
--    2064 + "cs" + "26" -> "2064cs/26"
--   - Không sửa chuỗi ma_lo của dữ liệu cũ năm 2026 trong DB (tránh hỏng tem QR đã in
--     và đơn xuất hàng export_orders.assignments).
--   - Khi kiểm trùng p_override_start_num, chặn trùng theo CẢ ma_lo lẫn (num, suffix, year)
--     để không tạo được "01cs/26" nếu "1cs/26" đã tồn tại.
--   - Copy nguyên vẹn thân hàm create_lot_prediction_batch từ 20261288_banh_3333_exact_weight.sql
--     (giữ nguyên logic bành 33.33 = 100/3 kg, 105% QK hồ, 3 tầng, tách hồ).
--
-- Chạy tay trên Supabase SQL Editor SAU 20261288. Idempotent (chạy lại an toàn).
-- =============================================================================

-- ── 1. Helper thuần định dạng mã lô 2 chữ số ─────────────────────────────────
CREATE OR REPLACE FUNCTION public.product_format_ma_lo(
  p_num    INTEGER,
  p_suffix TEXT,
  p_year   TEXT
) RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN COALESCE(p_suffix, '') = ''
      THEN lpad(p_num::text, GREATEST(2, length(p_num::text)), '0') || '/' || COALESCE(p_year, '')
    ELSE lpad(p_num::text, GREATEST(2, length(p_num::text)), '0') || p_suffix || '/' || COALESCE(p_year, '')
  END;
$$;

GRANT EXECUTE ON FUNCTION public.product_format_ma_lo(INTEGER, TEXT, TEXT) TO authenticated, service_role;

-- ── 2. create_lot_prediction_batch (copy từ 20261288, dùng product_format_ma_lo) ─
CREATE OR REPLACE FUNCTION public.create_lot_prediction_batch(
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
  p_continue_lot_id         UUID DEFAULT NULL,
  p_requested_trailing_banh INTEGER DEFAULT NULL,
  p_max_per_kien            INTEGER DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ngan                RECORD;
  v_is_latex            BOOLEAN;
  v_max_per_kien        INTEGER;
  v_pending             public.lot_prediction_lots;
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
  v_lot_weight_kg       NUMERIC;
  v_n_max               INTEGER;
  v_n                   INTEGER;
  v_leftover_kg         NUMERIC;
  v_leftover_kien_count INTEGER;
  v_after_kien_kg       NUMERIC;
  v_leftover_banh_count INTEGER := 0;
  v_partial_letter      TEXT := NULL;
  v_trailing_allocs     JSONB := '{}'::jsonb;
  v_created_ids         UUID[] := '{}';
  v_new_id              UUID;
  v_ma_lo               TEXT;
  v_i                   INTEGER;
  v_unassignable        TEXT[];
  v_pending_unassign    TEXT[];
  v_pending_mpk         INTEGER;
  v_allocs              JSONB;
  v_ka UUID; v_kb UUID; v_kc UUID; v_kd UUID;
  v_ba UUID; v_bb UUID; v_bc UUID; v_bd UUID;
  v_letter              TEXT;
  v_cur_ngan            UUID;
  v_alloc_banh          INTEGER;
  v_real_banh           INTEGER;
  v_draft_banh          INTEGER;
  v_existing_banh       INTEGER;
  v_need_banh           INTEGER;
  v_take_banh           INTEGER;
  v_take_kg             NUMERIC;
  v_arr                 JSONB;
  v_all_filled          BOOLEAN;
  v_pending_real_lot_id UUID;
  v_check_banh          INTEGER;
BEGIN
  SELECT * INTO v_ngan FROM ngans WHERE id = p_ngan_id AND factory_id = p_factory_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ngăn không tìm thấy hoặc không thuộc nhà máy này';
  END IF;

  v_is_latex := (
    lower(COALESCE(p_day_chuyen, '')) LIKE '%nước%'
    OR lower(COALESCE(p_day_chuyen, '')) LIKE '%nuoc%'
    OR lot_prediction_ngan_day_chuyen(v_ngan.loai_nl) = 'Mủ nước'
  );
  v_max_per_kien := GREATEST(
    1,
    COALESCE(
      NULLIF(p_max_per_kien, 0),
      ROUND(p_kien_weight_kg / GREATEST(public.product_effective_banh_kg(COALESCE(p_loai_banh, 35)), 0.01))::INTEGER,
      36
    )
  );

  -- Mủ nước: dự đoán tối đa 105% QK hồ (2026-12-13); Mủ tạp: giữ trần 110%
  v_cap_kg := CASE WHEN v_is_latex THEN COALESCE(v_ngan.tong_kho, 0) * 1.05 ELSE COALESCE(v_ngan.tong_kho, 0) * 1.10 END;

  SELECT COALESCE(u.predicted_kg, 0) INTO v_used_kg_predicted
  FROM lot_prediction_ngans_used_kg(p_factory_id, ARRAY[p_ngan_id]) u;
  v_used_kg_predicted := COALESCE(v_used_kg_predicted, 0);

  v_used_kg := COALESCE(p_existing_real_kg, 0) + v_used_kg_predicted + COALESCE(p_reserved_kg, 0);
  v_available_kg := GREATEST(0, v_cap_kg - v_used_kg);

  IF p_continue_lot_id IS NOT NULL AND p_carry_resolution = 'continue' THEN
    SELECT p.* INTO v_pending
    FROM lot_prediction_lots p
    WHERE p.id = p_continue_lot_id
      AND p.factory_id = p_factory_id
      AND lower(trim(COALESCE(p.loai_csr, ''))) = lower(trim(p_loai_csr))
      AND p.loai_banh = p_loai_banh
      AND lower(trim(COALESCE(p.suffix, ''))) = lower(trim(COALESCE(p_suffix, '')))
      AND p.year = p_year
      AND p.trang_thai <> 'Hủy'
      AND public.lot_prediction_has_open_slot(p, v_max_per_kien)
    FOR UPDATE;
    v_pending_found := FOUND;
  END IF;

  IF NOT v_pending_found THEN
    SELECT p.* INTO v_pending
    FROM lot_prediction_lots p
    WHERE p.factory_id = p_factory_id
      AND lower(trim(COALESCE(p.loai_csr, ''))) = lower(trim(p_loai_csr))
      AND p.loai_banh = p_loai_banh
      AND lower(trim(COALESCE(p.suffix, ''))) = lower(trim(COALESCE(p_suffix, '')))
      AND p.year = p_year
      AND p.trang_thai <> 'Hủy'
      AND p.carry_over_status <> 'abandoned'
      AND public.lot_prediction_has_open_slot(p, v_max_per_kien)
    ORDER BY (CASE WHEN p.carry_over_status = 'pending' THEN 0 ELSE 1 END), p.num DESC, p.created_at DESC
    LIMIT 1
    FOR UPDATE;
    v_pending_found := FOUND;
  END IF;

  IF v_pending_found AND p_carry_resolution IS NULL THEN
    RAISE EXCEPTION 'CARRY_PENDING:%:%', v_pending.id, v_pending.ma_lo;
  END IF;

  IF NOT v_pending_found AND p_real_lot_ma_lo IS NOT NULL THEN
    PERFORM 1 FROM lot_prediction_lots
    WHERE factory_id = p_factory_id
      AND lower(trim(loai_csr)) = lower(trim(p_loai_csr))
      AND lower(trim(ma_lo)) = lower(trim(p_real_lot_ma_lo))
      AND trang_thai <> 'Hủy';
    IF NOT FOUND THEN
      v_bridge_needed := true;
    END IF;
  END IF;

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
      kien_weight_kg, max_per_kien, origin_batch_id, last_batch_id, unassignable_kien,
      carry_over_status, trang_thai, created_by
    ) VALUES (
      p_factory_id, p_real_lot_ma_lo, p_real_lot_num, p_suffix, p_year, p_loai_csr, p_loai_banh, p_boc, p_tham,
      p_kien_weight_kg, v_max_per_kien, v_batch_id, v_batch_id, v_unassignable,
      'pending', 'Dự kiến', p_created_by
    ) RETURNING id INTO v_new_id;
    SELECT * INTO v_pending FROM lot_prediction_lots WHERE id = v_new_id;
    v_pending_found := true;
  END IF;

  v_continue := v_pending_found AND (p_carry_resolution = 'continue' OR v_bridge_needed);

  -- Dãy số lô theo (factory_id, loai_csr, suffix, year) — KHÔNG lọc theo loai_banh
  SELECT GREATEST(
    COALESCE((SELECT MAX(num) FROM lots
      WHERE factory_id = p_factory_id
        AND lower(trim(COALESCE(loai_csr, ''))) = lower(trim(p_loai_csr))
        AND lower(trim(COALESCE(suffix, ''))) = lower(trim(COALESCE(p_suffix, '')))
        AND year = p_year), 0),
    COALESCE((SELECT MAX(num) FROM lot_prediction_lots
      WHERE factory_id = p_factory_id
        AND lower(trim(COALESCE(loai_csr, ''))) = lower(trim(p_loai_csr))
        AND lower(trim(COALESCE(suffix, ''))) = lower(trim(COALESCE(p_suffix, '')))
        AND year = p_year
        AND trang_thai <> 'Hủy'), 0)
  ) INTO v_max_series_num;

  IF v_continue THEN
    SELECT COALESCE(array_agg(lower(u)), '{}'::text[]) INTO v_pending_unassign
      FROM unnest(COALESCE(v_pending.unassignable_kien, '{}'::text[])) u;
    v_pending_mpk := GREATEST(1, COALESCE(v_pending.max_per_kien, v_max_per_kien, 36));
    v_allocs := COALESCE(v_pending.kien_allocations, '{}'::jsonb);
    v_ka := v_pending.kien_a_ngan_id; v_kb := v_pending.kien_b_ngan_id;
    v_kc := v_pending.kien_c_ngan_id; v_kd := v_pending.kien_d_ngan_id;
    v_ba := v_pending.kien_a_batch_id; v_bb := v_pending.kien_b_batch_id;
    v_bc := v_pending.kien_c_batch_id; v_bd := v_pending.kien_d_batch_id;

    -- Tìm real_lot_id tương ứng của lô dở dang để không trừ đúp các bành đã quét thực tế (vd tách hồ)
    v_pending_real_lot_id := v_pending.real_lot_id;
    IF v_pending_real_lot_id IS NULL THEN
      SELECT l.id INTO v_pending_real_lot_id
      FROM lots l
      WHERE l.factory_id = p_factory_id
        AND lower(trim(l.ma_lo)) = lower(trim(v_pending.ma_lo))
        AND lower(trim(COALESCE(l.loai_csr, ''))) = lower(trim(v_pending.loai_csr))
      ORDER BY l.created_at DESC
      LIMIT 1;
    END IF;

    FOREACH v_letter IN ARRAY ARRAY['a', 'b', 'c', 'd'] LOOP
      v_cur_ngan := CASE v_letter WHEN 'a' THEN v_ka WHEN 'b' THEN v_kb WHEN 'c' THEN v_kc ELSE v_kd END;
      v_alloc_banh := public.lot_prediction_kien_allocated_banh(v_allocs, v_letter, v_cur_ngan, v_pending_unassign, v_pending_mpk);

      v_real_banh := 0;
      IF v_pending_real_lot_id IS NOT NULL THEN
        SELECT COALESCE(SUM(CASE v_letter
          WHEN 'a' THEN lt.kien_a WHEN 'b' THEN lt.kien_b WHEN 'c' THEN lt.kien_c ELSE lt.kien_d END), 0)::INTEGER
        INTO v_real_banh
        FROM lot_transactions lt
        WHERE lt.lot_id = v_pending_real_lot_id;
      END IF;

      SELECT COALESCE(SUM(d.so_banh), 0)::INTEGER INTO v_draft_banh
      FROM product_confirm_drafts d
      WHERE d.factory_id = p_factory_id
        AND lower(trim(d.ma_lo)) = lower(trim(v_pending.ma_lo))
        AND lower(trim(COALESCE(d.loai_csr, ''))) = lower(trim(v_pending.loai_csr))
        AND lower(d.kien) = v_letter;

      v_existing_banh := GREATEST(v_alloc_banh, v_real_banh + v_draft_banh);
      v_need_banh := GREATEST(0, v_pending_mpk - v_existing_banh);
      CONTINUE WHEN v_need_banh <= 0;

      IF v_is_latex THEN
        v_take_banh := LEAST(v_need_banh, GREATEST(0, FLOOR((v_available_kg + 0.0001) / GREATEST(public.product_effective_banh_kg(p_loai_banh), 0.01))::INTEGER));
        EXIT WHEN v_take_banh <= 0;

        IF v_existing_banh = 0 AND v_take_banh = v_pending_mpk THEN
          v_take_kg := LEAST(v_available_kg, v_pending.kien_weight_kg);
          CASE v_letter
            WHEN 'a' THEN v_ka := p_ngan_id; v_ba := v_batch_id;
            WHEN 'b' THEN v_kb := p_ngan_id; v_bb := v_batch_id;
            WHEN 'c' THEN v_kc := p_ngan_id; v_bc := v_batch_id;
            ELSE v_kd := p_ngan_id; v_bd := v_batch_id;
          END CASE;
          v_available_kg := GREATEST(0, v_available_kg - v_take_kg);
        ELSE
          v_take_kg := public.product_banh_weight_kg(v_take_banh, p_loai_banh);
          v_arr := CASE
            WHEN jsonb_typeof(v_allocs -> v_letter) = 'array' THEN v_allocs -> v_letter
            ELSE '[]'::jsonb
          END;
          v_arr := v_arr || jsonb_build_array(
            jsonb_build_object('ngan_id', p_ngan_id, 'batch_id', v_batch_id, 'banh', v_take_banh, 'kg', v_take_kg)
          );
          v_allocs := jsonb_set(v_allocs, ARRAY[v_letter], v_arr, true);
          CASE v_letter
            WHEN 'a' THEN v_ka := COALESCE(v_ka, p_ngan_id); v_ba := v_batch_id;
            WHEN 'b' THEN v_kb := COALESCE(v_kb, p_ngan_id); v_bb := v_batch_id;
            WHEN 'c' THEN v_kc := COALESCE(v_kc, p_ngan_id); v_bc := v_batch_id;
            ELSE v_kd := COALESCE(v_kd, p_ngan_id); v_bd := v_batch_id;
          END CASE;
          v_available_kg := GREATEST(0, v_available_kg - v_take_kg);
        END IF;
      ELSE
        EXIT WHEN v_available_kg < v_pending.kien_weight_kg;
        IF v_existing_banh = 0 THEN
          CASE v_letter
            WHEN 'a' THEN v_ka := p_ngan_id; v_ba := v_batch_id;
            WHEN 'b' THEN v_kb := p_ngan_id; v_bb := v_batch_id;
            WHEN 'c' THEN v_kc := p_ngan_id; v_bc := v_batch_id;
            ELSE v_kd := p_ngan_id; v_bd := v_batch_id;
          END CASE;
          v_available_kg := GREATEST(0, v_available_kg - v_pending.kien_weight_kg);
        END IF;
      END IF;
    END LOOP;

    v_all_filled := true;
    FOREACH v_letter IN ARRAY ARRAY['a', 'b', 'c', 'd'] LOOP
      v_cur_ngan := CASE v_letter WHEN 'a' THEN v_ka WHEN 'b' THEN v_kb WHEN 'c' THEN v_kc ELSE v_kd END;
      v_alloc_banh := public.lot_prediction_kien_allocated_banh(v_allocs, v_letter, v_cur_ngan, v_pending_unassign, v_pending_mpk);
      v_real_banh := 0;
      IF v_pending_real_lot_id IS NOT NULL THEN
        SELECT COALESCE(SUM(CASE v_letter
          WHEN 'a' THEN lt.kien_a WHEN 'b' THEN lt.kien_b WHEN 'c' THEN lt.kien_c ELSE lt.kien_d END), 0)::INTEGER
        INTO v_real_banh
        FROM lot_transactions lt
        WHERE lt.lot_id = v_pending_real_lot_id;
      END IF;
      SELECT COALESCE(SUM(d.so_banh), 0)::INTEGER INTO v_draft_banh
      FROM product_confirm_drafts d
      WHERE d.factory_id = p_factory_id
        AND lower(trim(d.ma_lo)) = lower(trim(v_pending.ma_lo))
        AND lower(trim(COALESCE(d.loai_csr, ''))) = lower(trim(v_pending.loai_csr))
        AND lower(d.kien) = v_letter;
      v_check_banh := GREATEST(v_alloc_banh, v_real_banh + v_draft_banh);
      IF v_check_banh < v_pending_mpk THEN
        v_all_filled := false;
      END IF;
    END LOOP;

    UPDATE lot_prediction_lots SET
      kien_a_ngan_id = v_ka, kien_b_ngan_id = v_kb, kien_c_ngan_id = v_kc, kien_d_ngan_id = v_kd,
      kien_a_batch_id = v_ba, kien_b_batch_id = v_bb, kien_c_batch_id = v_bc, kien_d_batch_id = v_bd,
      kien_allocations = v_allocs,
      max_per_kien = v_pending_mpk,
      real_lot_id = COALESCE(real_lot_id, v_pending_real_lot_id),
      carry_over_status = CASE WHEN v_all_filled THEN 'continued' ELSE 'pending' END,
      last_batch_id = v_batch_id
    WHERE id = v_pending.id;

    v_next_num := GREATEST(v_pending.num, v_max_series_num);
  ELSE
    IF p_override_start_num IS NOT NULL THEN
      v_ma_lo := public.product_format_ma_lo(p_override_start_num, p_suffix, p_year);
      IF EXISTS (
           SELECT 1 FROM lots
           WHERE factory_id = p_factory_id
             AND lower(trim(COALESCE(loai_csr, ''))) = lower(trim(p_loai_csr))
             AND (
               lower(trim(ma_lo)) = lower(trim(v_ma_lo))
               OR (
                 num = p_override_start_num
                 AND lower(trim(COALESCE(suffix, ''))) = lower(trim(COALESCE(p_suffix, '')))
                 AND year = p_year
               )
             )
         )
         OR EXISTS (
           SELECT 1 FROM lot_prediction_lots
           WHERE factory_id = p_factory_id
             AND lower(trim(loai_csr)) = lower(trim(p_loai_csr))
             AND trang_thai <> 'Hủy'
             AND (
               lower(trim(ma_lo)) = lower(trim(v_ma_lo))
               OR (
                 num = p_override_start_num
                 AND lower(trim(COALESCE(suffix, ''))) = lower(trim(COALESCE(p_suffix, '')))
                 AND year = p_year
               )
             )
         ) THEN
        RAISE EXCEPTION 'Số lô % đã tồn tại ở chủng loại % (trùng mã lô %), vui lòng chọn số khác.',
          p_override_start_num, p_loai_csr, v_ma_lo;
      END IF;
      v_next_num := p_override_start_num;
    ELSE
      v_next_num := v_max_series_num + 1;
    END IF;
  END IF;

  v_fresh_start_num := CASE WHEN v_continue THEN v_next_num + 1 ELSE v_next_num END;

  v_lot_weight_kg := 4 * p_kien_weight_kg;
  v_n_max := FLOOR((v_available_kg + 0.0001) / v_lot_weight_kg)::INTEGER;
  v_n := LEAST(COALESCE(p_requested_lot_count, v_n_max), v_n_max);
  IF v_n < 0 THEN v_n := 0; END IF;

  v_i := 0;
  WHILE v_i < v_n LOOP
    v_ma_lo := public.product_format_ma_lo(v_fresh_start_num + v_i, p_suffix, p_year);
    INSERT INTO lot_prediction_lots (
      factory_id, ma_lo, num, suffix, year, loai_csr, loai_banh, boc, tham,
      kien_weight_kg, max_per_kien, origin_batch_id, last_batch_id,
      kien_a_ngan_id, kien_b_ngan_id, kien_c_ngan_id, kien_d_ngan_id,
      kien_a_batch_id, kien_b_batch_id, kien_c_batch_id, kien_d_batch_id,
      carry_over_status, trang_thai, created_by
    ) VALUES (
      p_factory_id, v_ma_lo, v_fresh_start_num + v_i, p_suffix, p_year, p_loai_csr, p_loai_banh, p_boc, p_tham,
      p_kien_weight_kg, v_max_per_kien, v_batch_id, v_batch_id,
      p_ngan_id, p_ngan_id, p_ngan_id, p_ngan_id,
      v_batch_id, v_batch_id, v_batch_id, v_batch_id,
      'none', 'Dự kiến', p_created_by
    ) RETURNING id INTO v_new_id;
    v_created_ids := array_append(v_created_ids, v_new_id);
    v_i := v_i + 1;
  END LOOP;

  IF v_n = v_n_max OR p_requested_trailing_kien IS NOT NULL OR p_requested_trailing_banh IS NOT NULL THEN
    v_leftover_kg := GREATEST(0, v_available_kg - v_n * v_lot_weight_kg);
    v_leftover_kien_count := LEAST(FLOOR((v_leftover_kg + 0.0001) / p_kien_weight_kg)::INTEGER, 3);
    IF p_requested_trailing_kien IS NOT NULL THEN
      v_leftover_kien_count := LEAST(GREATEST(p_requested_trailing_kien, 0), v_leftover_kien_count);
    END IF;

    v_after_kien_kg := GREATEST(0, v_leftover_kg - v_leftover_kien_count * p_kien_weight_kg);
    v_leftover_banh_count := 0;
    IF v_is_latex THEN
      v_leftover_banh_count := LEAST(
        v_max_per_kien - 1,
        GREATEST(0, FLOOR((v_after_kien_kg + 0.0001) / GREATEST(public.product_effective_banh_kg(p_loai_banh), 0.01))::INTEGER)
      );
      IF p_requested_trailing_banh IS NOT NULL THEN
        v_leftover_banh_count := LEAST(GREATEST(p_requested_trailing_banh, 0), v_leftover_banh_count);
      END IF;
    END IF;

    IF v_leftover_kien_count >= 1 OR v_leftover_banh_count >= 1 THEN
      v_ma_lo := public.product_format_ma_lo(v_fresh_start_num + v_n, p_suffix, p_year);

      v_trailing_allocs := '{}'::jsonb;
      v_partial_letter := NULL;
      IF v_leftover_banh_count >= 1 THEN
        v_partial_letter := CASE v_leftover_kien_count
          WHEN 0 THEN 'a'
          WHEN 1 THEN 'b'
          WHEN 2 THEN 'c'
          ELSE 'd'
        END;
        v_trailing_allocs := jsonb_build_object(
          v_partial_letter,
          jsonb_build_array(
            jsonb_build_object(
              'ngan_id', p_ngan_id,
              'batch_id', v_batch_id,
              'banh', v_leftover_banh_count,
              'kg', public.product_banh_weight_kg(v_leftover_banh_count, p_loai_banh)
            )
          )
        );
      END IF;

      INSERT INTO lot_prediction_lots (
        factory_id, ma_lo, num, suffix, year, loai_csr, loai_banh, boc, tham,
        kien_weight_kg, max_per_kien, kien_allocations, origin_batch_id, last_batch_id,
        kien_a_ngan_id, kien_b_ngan_id, kien_c_ngan_id, kien_d_ngan_id,
        kien_a_batch_id, kien_b_batch_id, kien_c_batch_id, kien_d_batch_id,
        carry_over_status, trang_thai, created_by
      ) VALUES (
        p_factory_id, v_ma_lo, v_fresh_start_num + v_n, p_suffix, p_year, p_loai_csr, p_loai_banh, p_boc, p_tham,
        p_kien_weight_kg, v_max_per_kien, v_trailing_allocs, v_batch_id, v_batch_id,
        CASE WHEN v_leftover_kien_count >= 1 OR v_partial_letter = 'a' THEN p_ngan_id ELSE NULL END,
        CASE WHEN v_leftover_kien_count >= 2 OR v_partial_letter = 'b' THEN p_ngan_id ELSE NULL END,
        CASE WHEN v_leftover_kien_count >= 3 OR v_partial_letter = 'c' THEN p_ngan_id ELSE NULL END,
        CASE WHEN v_partial_letter = 'd' THEN p_ngan_id ELSE NULL END,
        CASE WHEN v_leftover_kien_count >= 1 OR v_partial_letter = 'a' THEN v_batch_id ELSE NULL END,
        CASE WHEN v_leftover_kien_count >= 2 OR v_partial_letter = 'b' THEN v_batch_id ELSE NULL END,
        CASE WHEN v_leftover_kien_count >= 3 OR v_partial_letter = 'c' THEN v_batch_id ELSE NULL END,
        CASE WHEN v_partial_letter = 'd' THEN v_batch_id ELSE NULL END,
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
    'trailing_kien_count', COALESCE(v_leftover_kien_count, 0),
    'trailing_banh_count', COALESCE(v_leftover_banh_count, 0),
    'next_num', v_fresh_start_num,
    'carry_continued', v_continue,
    'created_ids', to_jsonb(v_created_ids)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_lot_prediction_batch(
  UUID, UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, INTEGER, TEXT, UUID,
  NUMERIC, TEXT, INTEGER, TEXT[], INTEGER, BOOLEAN, INTEGER, UUID, INTEGER, INTEGER
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_lot_prediction_batch(
  UUID, UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, INTEGER, TEXT, UUID,
  NUMERIC, TEXT, INTEGER, TEXT[], INTEGER, BOOLEAN, INTEGER, UUID, INTEGER, INTEGER
) TO service_role;
