-- Migration: 20261263_lot_unique_by_csr.sql
--
-- Phân lập tính duy nhất của mã lô (`ma_lo`) theo CHỦNG LOẠI (`loai_csr`) trong phạm vi nhà máy:
-- Mỗi chủng loại + nguồn gốc (vd CSR10, CSRCV50, CSRCV60, CSRL, CSR3L, CSR5S nguồn NT PEFC CS)
-- có dãy số lô riêng bắt đầu từ 01cs/26 mà không bị báo trùng với chủng loại khác.
--
-- 1) Đổi UNIQUE trên `lot_prediction_lots` từ (factory_id, ma_lo) → (factory_id, lower(trim(loai_csr)), lower(trim(ma_lo))) WHERE trang_thai <> 'Hủy'
-- 2) Đổi UNIQUE INDEX trên `lots` từ (factory_id, lower(trim(ma_lo))) → (factory_id, lower(trim(COALESCE(loai_csr, ''))), lower(trim(ma_lo)))
-- 3) Cập nhật 4 RPC:
--    - create_lot_prediction_batch (kiểm trùng & bridge theo cả loai_csr, loại lô Hủy)
--    - update_predicted_lot_kiens (khớp lots & nháp theo cả loai_csr)
--    - transfer_predicted_kiens_ngan (khớp lot_prediction_lots theo ngăn nguồn + loai_csr, khớp lots & nháp theo loai_csr)
--    - submit_confirm_draft_batch (khớp lots & lot_prediction_lots theo cả loai_csr)
--
-- Chạy tay trên Supabase SQL Editor SAU 20261262, TRƯỚC deploy. Idempotent.

-- ── 1. Đổi ràng buộc UNIQUE của lot_prediction_lots theo (factory_id, loai_csr, ma_lo) ──────
DO $$
DECLARE
  r RECORD;
BEGIN
  IF to_regclass('public.lot_prediction_lots') IS NOT NULL THEN
    -- Gỡ mọi UNIQUE constraint trên (factory_id, ma_lo) chưa có loai_csr
    FOR r IN
      SELECT c.conname
      FROM pg_constraint c
      WHERE c.conrelid = 'public.lot_prediction_lots'::regclass
        AND c.contype = 'u'
        AND pg_get_constraintdef(c.oid) LIKE '%ma_lo%'
        AND pg_get_constraintdef(c.oid) NOT LIKE '%loai_csr%'
    LOOP
      EXECUTE format('ALTER TABLE public.lot_prediction_lots DROP CONSTRAINT IF EXISTS %I', r.conname);
    END LOOP;

    -- Gỡ mọi UNIQUE index rời trên (factory_id, ma_lo) chưa có loai_csr
    FOR r IN
      SELECT i.indexname
      FROM pg_indexes i
      WHERE i.schemaname = 'public'
        AND i.tablename = 'lot_prediction_lots'
        AND i.indexdef ILIKE 'CREATE UNIQUE INDEX%'
        AND i.indexdef LIKE '%ma_lo%'
        AND i.indexdef NOT LIKE '%loai_csr%'
    LOOP
      EXECUTE format('DROP INDEX IF EXISTS public.%I', r.indexname);
    END LOOP;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_lot_prediction_lots_factory_csr_ma_lo_unique
  ON public.lot_prediction_lots (factory_id, lower(trim(loai_csr)), lower(trim(ma_lo)))
  WHERE trang_thai <> 'Hủy';

-- ── 2. Đổi UNIQUE INDEX của lots theo (factory_id, loai_csr, ma_lo) ─────────────────────────
DROP INDEX IF EXISTS public.idx_lots_factory_ma_lo_unique;

CREATE UNIQUE INDEX IF NOT EXISTS idx_lots_factory_csr_ma_lo_unique
  ON public.lots (factory_id, lower(trim(COALESCE(loai_csr, ''))), lower(trim(ma_lo)));

-- ── 3. create_lot_prediction_batch (kiểm trùng & bridge theo cả loai_csr) ───────────────────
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
      WHERE factory_id = p_factory_id AND loai_csr = p_loai_csr AND loai_banh = p_loai_banh AND suffix = p_suffix AND year = p_year AND trang_thai <> 'Hủy'), 0)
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
      IF EXISTS (
           SELECT 1 FROM lots
           WHERE factory_id = p_factory_id
             AND lower(trim(COALESCE(loai_csr, ''))) = lower(trim(p_loai_csr))
             AND lower(trim(ma_lo)) = lower(trim(v_ma_lo))
         )
         OR EXISTS (
           SELECT 1 FROM lot_prediction_lots
           WHERE factory_id = p_factory_id
             AND lower(trim(loai_csr)) = lower(trim(p_loai_csr))
             AND lower(trim(ma_lo)) = lower(trim(v_ma_lo))
             AND trang_thai <> 'Hủy'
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

-- ── 4. update_predicted_lot_kiens (khớp lots & nháp theo cả loai_csr) ───────────────────────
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
  PERFORM pg_advisory_xact_lock(hashtext(p_factory_id::text || ':' || lower(trim(v_pred.loai_csr)) || ':' || lower(trim(v_pred.ma_lo))));

  v_a := v_pred.kien_a_ngan_id; v_b := v_pred.kien_b_ngan_id; v_c := v_pred.kien_c_ngan_id; v_d := v_pred.kien_d_ngan_id;
  v_ba := v_pred.kien_a_batch_id; v_bb := v_pred.kien_b_batch_id; v_bc := v_pred.kien_c_batch_id; v_bd := v_pred.kien_d_batch_id;
  SELECT COALESCE(array_agg(lower(u)), '{}'::text[]) INTO v_unassign
    FROM unnest(COALESCE(v_pred.unassignable_kien, '{}'::text[])) u;
  SELECT l.id INTO v_lot_id FROM lots l
    WHERE l.factory_id = p_factory_id
      AND lower(trim(COALESCE(l.loai_csr, ''))) = lower(trim(v_pred.loai_csr))
      AND lower(trim(l.ma_lo)) = lower(trim(v_pred.ma_lo))
    LIMIT 1;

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
      WHERE d.factory_id = p_factory_id
        AND lower(trim(COALESCE(d.loai_csr, ''))) = lower(trim(v_pred.loai_csr))
        AND lower(trim(d.ma_lo)) = lower(trim(v_pred.ma_lo))
        AND d.kien = v_letter;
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

-- ── 5. transfer_predicted_kiens_ngan (khớp đúng ngăn nguồn & loai_csr) ──────────────────────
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
  v_item_csr     TEXT;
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
    PERFORM pg_advisory_xact_lock(hashtext(p_factory_id::text || ':' || lower(v_ma_lo)));
  END LOOP;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_ma_lo := btrim(COALESCE(v_item->>'ma_lo', ''));
    v_kien := upper(btrim(COALESCE(v_item->>'kien', '')));
    v_item_csr := NULLIF(btrim(COALESCE(v_item->>'loai_csr', '')), '');
    IF v_ma_lo = '' OR v_kien NOT IN ('A', 'B', 'C', 'D') THEN
      RAISE EXCEPTION 'Dòng chuyển ngăn không hợp lệ (%).', v_item::text;
    END IF;
    IF (COALESCE(v_item_csr, '') || '|' || v_ma_lo || '|' || v_kien) = ANY (v_seen) THEN CONTINUE; END IF;
    v_seen := array_append(v_seen, COALESCE(v_item_csr, '') || '|' || v_ma_lo || '|' || v_kien);

    SELECT * INTO v_pred FROM lot_prediction_lots
      WHERE factory_id = p_factory_id
        AND lower(trim(ma_lo)) = lower(trim(v_ma_lo))
        AND trang_thai <> 'Hủy'
        AND (v_item_csr IS NULL OR lower(trim(loai_csr)) = lower(trim(v_item_csr)))
        AND (
          CASE v_kien
            WHEN 'A' THEN kien_a_ngan_id WHEN 'B' THEN kien_b_ngan_id
            WHEN 'C' THEN kien_c_ngan_id WHEN 'D' THEN kien_d_ngan_id END
        ) = p_source_ngan_id
      LIMIT 1
      FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Kiện % lô % hiện không thuộc ngăn % (vừa bị thay đổi) — tải lại danh sách.', v_kien, v_ma_lo, v_src.ma_ngan;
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
    SELECT l.id INTO v_lot_id FROM lots l
      WHERE l.factory_id = p_factory_id
        AND lower(trim(COALESCE(l.loai_csr, ''))) = lower(trim(v_pred.loai_csr))
        AND lower(trim(l.ma_lo)) = lower(trim(v_ma_lo))
      LIMIT 1;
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
      WHERE d.factory_id = p_factory_id
        AND lower(trim(COALESCE(d.loai_csr, ''))) = lower(trim(v_pred.loai_csr))
        AND lower(trim(d.ma_lo)) = lower(trim(v_ma_lo))
        AND d.kien = v_kien;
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
        WHERE factory_id = p_factory_id
          AND lower(trim(COALESCE(loai_csr, ''))) = lower(trim(v_pred.loai_csr))
          AND lower(trim(ma_lo)) = lower(trim(v_ma_lo))
          AND kien = v_kien;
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

-- ── 6. submit_confirm_draft_batch (khớp lots & lot_prediction_lots theo cả loai_csr) ─────────
CREATE OR REPLACE FUNCTION submit_confirm_draft_batch(
  p_draft_ids  UUID[],
  p_user_id    UUID,
  p_recomputed JSONB
) RETURNS TABLE (
  draft_id    UUID,
  lot_id      UUID,
  ma_lo       TEXT,
  kien        TEXT,
  so_kg       NUMERIC,
  ngan_doi_tu UUID
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_draft            RECORD;
  v_match            TEXT[];
  v_num              INTEGER;
  v_suffix           TEXT;
  v_year             TEXT;
  v_lot_id           UUID;
  v_lot_status       TEXT;
  v_lot_csr          TEXT;
  v_lot_banh         NUMERIC;
  v_lot_boc          TEXT;
  v_max_per_kien     INTEGER;
  v_so_kg            NUMERIC;
  v_existing_banh    NUMERIC;
  v_ngan_tong_kho    NUMERIC;
  v_ngan_trang_thai  TEXT;
  v_ngan_ma          TEXT;
  v_existing_real_kg NUMERIC;
  v_cap_kg           NUMERIC;
  v_existing_boc     TEXT;
  v_existing_pallet  TEXT[];
  v_touched_lots     UUID[] := '{}';
  v_dup_count        INTEGER;
  v_actor_role       TEXT;
  v_touched_ngans    UUID[] := '{}';
  v_ngan_id          UUID;
  v_nap              JSONB;
  v_plan_ngan        UUID;
  v_from_ngan        UUID;
  v_draft_ngan       UUID;
BEGIN
  IF p_draft_ids IS NULL OR array_length(p_draft_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'Danh sách nháp trống.';
  END IF;

  SELECT COUNT(DISTINCT x) INTO v_dup_count FROM unnest(p_draft_ids) x;
  IF v_dup_count <> array_length(p_draft_ids, 1) THEN
    RAISE EXCEPTION 'Danh sách nháp có id trùng lặp.';
  END IF;

  IF (SELECT COUNT(*) FROM product_confirm_drafts WHERE id = ANY(p_draft_ids)) <> array_length(p_draft_ids, 1) THEN
    RAISE EXCEPTION 'Một số nháp không còn tồn tại — vui lòng tải lại danh sách.';
  END IF;
  IF (SELECT COUNT(*) FROM product_confirm_drafts WHERE id = ANY(p_draft_ids) AND created_by = p_user_id) <> array_length(p_draft_ids, 1) THEN
    RAISE EXCEPTION 'Không có quyền gửi một số nháp trong danh sách này.';
  END IF;

  SELECT role INTO v_actor_role FROM profiles WHERE id = p_user_id;

  PERFORM 1 FROM ngans
    WHERE id IN (SELECT DISTINCT ngan_id FROM product_confirm_drafts WHERE id = ANY(p_draft_ids))
    ORDER BY id FOR UPDATE;

  PERFORM 1 FROM lots lk
    WHERE lk.ma_lo IN (SELECT DISTINCT pcdk.ma_lo FROM product_confirm_drafts pcdk WHERE pcdk.id = ANY(p_draft_ids))
    ORDER BY lk.id FOR UPDATE;

  FOR v_draft IN
    SELECT * FROM product_confirm_drafts WHERE id = ANY(p_draft_ids) ORDER BY created_at ASC
  LOOP
    IF public.product_shift_is_locked(v_draft.factory_id, v_draft.ngay_sx, v_draft.ca)
       AND v_actor_role IS DISTINCT FROM 'admin' THEN
      RAISE EXCEPTION 'Ca sản xuất % - Ca % của lô % đã được duyệt & khóa, không thể gửi nháp này.',
        v_draft.ngay_sx, v_draft.ca, v_draft.ma_lo;
    END IF;

    PERFORM pg_advisory_xact_lock(
      hashtext(v_draft.factory_id::text || ':' || lower(trim(COALESCE(v_draft.loai_csr, ''))) || ':' || lower(trim(v_draft.ma_lo)))
    );

    v_draft_ngan := v_draft.ngan_id;
    v_from_ngan := NULL;

    v_lot_id := NULL;
    v_lot_status := NULL;
    v_lot_csr := NULL;
    v_lot_banh := NULL;
    v_lot_boc := NULL;
    SELECT l.id, l.trang_thai, l.loai_csr, l.loai_banh, l.boc
      INTO v_lot_id, v_lot_status, v_lot_csr, v_lot_banh, v_lot_boc
      FROM lots l
      WHERE l.factory_id = v_draft.factory_id
        AND lower(trim(l.ma_lo)) = lower(trim(v_draft.ma_lo))
        AND lower(trim(COALESCE(l.loai_csr, ''))) = lower(trim(COALESCE(v_draft.loai_csr, '')))
      ORDER BY l.created_at DESC LIMIT 1;

    v_existing_banh := 0;
    IF v_lot_id IS NOT NULL THEN
      SELECT COALESCE(SUM(
        CASE v_draft.kien
          WHEN 'A' THEN ltk.kien_a WHEN 'B' THEN ltk.kien_b WHEN 'C' THEN ltk.kien_c WHEN 'D' THEN ltk.kien_d
        END
      ), 0) INTO v_existing_banh
      FROM lot_transactions ltk WHERE ltk.lot_id = v_lot_id;
    END IF;

    IF v_existing_banh = 0 THEN
      v_plan_ngan := NULL;
      SELECT CASE v_draft.kien
          WHEN 'A' THEN p.kien_a_ngan_id WHEN 'B' THEN p.kien_b_ngan_id
          WHEN 'C' THEN p.kien_c_ngan_id WHEN 'D' THEN p.kien_d_ngan_id END
        INTO v_plan_ngan
        FROM lot_prediction_lots p
        WHERE p.factory_id = v_draft.factory_id
          AND lower(trim(p.ma_lo)) = lower(trim(v_draft.ma_lo))
          AND lower(trim(p.loai_csr)) = lower(trim(COALESCE(v_draft.loai_csr, '')))
          AND p.trang_thai <> 'Hủy'
        LIMIT 1;
      IF v_plan_ngan IS NOT NULL AND v_plan_ngan IS DISTINCT FROM v_draft_ngan THEN
        PERFORM 1 FROM ngans WHERE id = v_plan_ngan FOR UPDATE;
        UPDATE product_confirm_drafts pcu SET ngan_id = v_plan_ngan WHERE pcu.id = v_draft.id;
        v_from_ngan := v_draft_ngan;
        v_draft_ngan := v_plan_ngan;
      END IF;
    END IF;

    IF v_lot_id IS NULL THEN
      v_match := regexp_match(v_draft.ma_lo, '^(\d+)([a-z]*)/(\d{2,4})$');
      IF v_match IS NULL THEN
        RAISE EXCEPTION 'Mã lô "%" không hợp lệ.', v_draft.ma_lo;
      END IF;
      v_num := v_match[1]::INTEGER;
      v_suffix := v_match[2];
      v_year := v_match[3];
      INSERT INTO lots (
        factory_id, ma_lo, num, suffix, year, ngay_sx, ca, ngan_id, loai_csr, loai_banh,
        tong_banh, tong_kg, trang_thai, ghi_chu, day_chuyen, boc, tham, pallet, chi_thi
      ) VALUES (
        v_draft.factory_id, v_draft.ma_lo, v_num, v_suffix, v_year, v_draft.ngay_sx, v_draft.ca,
        v_draft_ngan, v_draft.loai_csr, v_draft.loai_banh, 0, 0, 'Dở dang', v_draft.ghi_chu,
        v_draft.day_chuyen, v_draft.boc, v_draft.tham, v_draft.pallet, v_draft.chi_thi
      ) RETURNING id INTO v_lot_id;
    ELSE
      IF v_lot_status NOT IN ('Dở dang', 'Do dang') THEN
        RAISE EXCEPTION 'Lô % đang ở trạng thái "%", không thể nhập thêm giao dịch.', v_draft.ma_lo, v_lot_status;
      END IF;

      IF v_lot_csr IS NOT NULL AND v_lot_csr IS DISTINCT FROM v_draft.loai_csr THEN
        RAISE EXCEPTION 'Cùng lô %, chủng loại (%) không khớp với kiện trước (%).', v_draft.ma_lo, v_draft.loai_csr, v_lot_csr;
      END IF;
      IF v_lot_banh IS NOT NULL AND v_lot_banh IS DISTINCT FROM v_draft.loai_banh THEN
        RAISE EXCEPTION 'Cùng lô %, loại bành (%kg) không khớp với kiện trước (%kg).', v_draft.ma_lo, v_draft.loai_banh, v_lot_banh;
      END IF;
      IF v_lot_boc IS NOT NULL AND v_lot_boc IS DISTINCT FROM v_draft.boc THEN
        RAISE EXCEPTION 'Cùng lô %, loại bọc (%) không khớp với kiện trước (%).', v_draft.ma_lo, v_draft.boc, v_lot_boc;
      END IF;
    END IF;

    SELECT (elem->>'max_per_kien')::INTEGER INTO v_max_per_kien
      FROM jsonb_array_elements(p_recomputed) elem
      WHERE (elem->>'draft_id')::UUID = v_draft.id;
    IF v_max_per_kien IS NULL THEN
      RAISE EXCEPTION 'Thiếu dữ liệu tính toán cho nháp %.', v_draft.id;
    END IF;
    v_so_kg := ROUND(v_draft.so_banh * v_draft.loai_banh, 2);

    IF v_existing_banh + v_draft.so_banh > v_max_per_kien THEN
      RAISE EXCEPTION 'Kiện % của lô % đã có % bành, nháp này (thêm % bành) sẽ vượt quá % bành cho phép.',
        v_draft.kien, v_draft.ma_lo, v_existing_banh, v_draft.so_banh, v_max_per_kien;
    END IF;

    v_existing_boc := NULL;
    v_existing_pallet := NULL;
    SELECT lt.boc, lt.pallet INTO v_existing_boc, v_existing_pallet
      FROM lot_transactions lt WHERE lt.lot_id = v_lot_id
      AND (
        CASE v_draft.kien
          WHEN 'A' THEN lt.kien_a WHEN 'B' THEN lt.kien_b WHEN 'C' THEN lt.kien_c WHEN 'D' THEN lt.kien_d
        END
      ) > 0
      ORDER BY lt.created_at DESC LIMIT 1;
    IF v_existing_boc IS NOT NULL AND v_existing_boc IS DISTINCT FROM v_draft.boc THEN
      RAISE EXCEPTION 'Bọc của kiện % lô % (%) không khớp lần nhập trước (%).', v_draft.kien, v_draft.ma_lo, v_draft.boc, v_existing_boc;
    END IF;
    IF v_existing_pallet IS NOT NULL AND array_length(v_existing_pallet, 1) > 0 AND v_existing_pallet IS DISTINCT FROM v_draft.pallet THEN
      RAISE EXCEPTION 'Pallet của kiện % lô % không khớp lần nhập trước.', v_draft.kien, v_draft.ma_lo;
    END IF;

    v_ngan_tong_kho := NULL;
    SELECT tong_kho, trang_thai, ma_ngan INTO v_ngan_tong_kho, v_ngan_trang_thai, v_ngan_ma
      FROM ngans WHERE id = v_draft_ngan AND factory_id = v_draft.factory_id;
    IF v_ngan_tong_kho IS NULL AND v_ngan_ma IS NULL THEN
      RAISE EXCEPTION 'Không tìm thấy ngăn nguồn cho lô % kiện %.', v_draft.ma_lo, v_draft.kien;
    END IF;
    IF v_ngan_trang_thai NOT IN ('Chờ sản xuất', 'Đang sản xuất') AND v_actor_role IS DISTINCT FROM 'admin' THEN
      RAISE EXCEPTION 'Ngăn % đang ở trạng thái "%" — không nhận thành phẩm (lô % kiện %). Báo quản trị viên mở lại ngăn.',
        v_ngan_ma, v_ngan_trang_thai, v_draft.ma_lo, v_draft.kien;
    END IF;

    SELECT COALESCE(SUM(lt.so_kg), 0) INTO v_existing_real_kg
      FROM lot_transactions lt JOIN lots l ON l.id = lt.lot_id
      WHERE lt.ngan_id = v_draft_ngan AND l.factory_id = v_draft.factory_id;
    v_cap_kg := COALESCE(v_ngan_tong_kho, 0) * 1.1;
    IF v_existing_real_kg + v_so_kg > v_cap_kg + 0.01 THEN
      RAISE EXCEPTION 'Ngăn % sẽ vượt quá 110%% sau khi gửi lô % kiện % — vui lòng kiểm tra lại.', v_ngan_ma, v_draft.ma_lo, v_draft.kien;
    END IF;

    v_nap := '{}'::jsonb;
    IF NULLIF(btrim(COALESCE(v_draft.nap, '')), '') IS NOT NULL THEN
      v_nap := lot_nap_sanitize(
        v_draft.factory_id,
        jsonb_build_object(lower(v_draft.kien), btrim(v_draft.nap)),
        ARRAY[
          CASE WHEN v_draft.kien = 'A' THEN v_draft.so_banh ELSE 0 END,
          CASE WHEN v_draft.kien = 'B' THEN v_draft.so_banh ELSE 0 END,
          CASE WHEN v_draft.kien = 'C' THEN v_draft.so_banh ELSE 0 END,
          CASE WHEN v_draft.kien = 'D' THEN v_draft.so_banh ELSE 0 END
        ],
        v_draft.pallet
      );
    END IF;

    INSERT INTO lot_transactions (lot_id, ngan_id, ca, ngay_nhap, kien_a, kien_b, kien_c, kien_d, so_banh, so_kg, created_by, boc, pallet, chi_thi, nap, quet_luc)
    VALUES (
      v_lot_id, v_draft_ngan, v_draft.ca, v_draft.ngay_sx,
      CASE WHEN v_draft.kien = 'A' THEN v_draft.so_banh ELSE 0 END,
      CASE WHEN v_draft.kien = 'B' THEN v_draft.so_banh ELSE 0 END,
      CASE WHEN v_draft.kien = 'C' THEN v_draft.so_banh ELSE 0 END,
      CASE WHEN v_draft.kien = 'D' THEN v_draft.so_banh ELSE 0 END,
      v_draft.so_banh, v_so_kg, v_draft.created_by, v_draft.boc, v_draft.pallet, v_draft.chi_thi, v_nap, v_draft.created_at
    );

    IF v_draft.boc IS NOT NULL THEN
      UPDATE lot_transactions ltb SET boc = v_draft.boc WHERE ltb.lot_id = v_lot_id;
    END IF;

    DELETE FROM product_confirm_drafts pcd WHERE pcd.id = v_draft.id;
    v_touched_lots := array_append(v_touched_lots, v_lot_id);
    v_touched_ngans := array_append(v_touched_ngans, v_draft_ngan);

    RETURN QUERY SELECT v_draft.id, v_lot_id, v_draft.ma_lo, v_draft.kien, v_so_kg, v_from_ngan;
  END LOOP;

  FOR v_lot_id IN SELECT DISTINCT unnest(v_touched_lots) LOOP
    PERFORM sync_lot_master_snapshot(v_lot_id);
  END LOOP;

  FOR v_ngan_id IN SELECT DISTINCT unnest(v_touched_ngans) LOOP
    PERFORM sync_ngan_production_status(v_ngan_id);
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION submit_confirm_draft_batch(UUID[], UUID, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION submit_confirm_draft_batch(UUID[], UUID, JSONB) TO service_role;
