-- Migration: 20261264_latex_3tier_lot_prediction.sql
--
-- Cải tiến Dự đoán số lô dây chuyền Mủ nước theo 3 tầng: Số lô · Số kiện · Số bành lẻ
-- (hạn mức dự đoán 100% QK hồ thay vì 110%; ví dụ hồ 7.013 kg bành 35 kg ⇒ tối đa 1 lô · 1 kiện · 20 bành = 7.000 kg).
-- Mủ tạp giữ nguyên dự đoán 2 tầng (Số lô · Kiện lẻ) với trần 110%.
--
-- 1) Thêm `kien_allocations JSONB` và `max_per_kien INTEGER` vào `lot_prediction_lots`
--    (lưu phân bổ từng phần bành theo hồ, vd {"b": [{"ngan_id": "...", "batch_id": "...", "banh": 20, "kg": 700}]}).
-- 2) Helper `lot_prediction_kien_allocated_banh` + `lot_prediction_has_open_slot`.
-- 3) Cập nhật `lot_prediction_ngans_used_kg` để tính đúng kg thực tế của kiện chia bành (`kien_allocations`).
-- 4) Cập nhật `create_lot_prediction_batch` thêm `p_requested_trailing_banh` & `p_max_per_kien` (hỗ trợ 3 tầng & nối tiếp kiện dở dang).
-- 5) Cập nhật `submit_confirm_draft_batch` tôn trọng `kien_allocations` khi 1 kiện được chia bành giữa 2 hồ.
--
-- Chạy tay trên Supabase SQL Editor SAU 20261263, TRƯỚC deploy. Idempotent.

-- ── 1. Bổ sung cột cho kiện chia bành trên lot_prediction_lots ──────────────────────────────
ALTER TABLE public.lot_prediction_lots
  ADD COLUMN IF NOT EXISTS kien_allocations JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.lot_prediction_lots
  ADD COLUMN IF NOT EXISTS max_per_kien INTEGER NULL;

COMMENT ON COLUMN public.lot_prediction_lots.kien_allocations IS
  'Phân bổ bành lẻ theo ngăn/hồ cho từng kiện {a|b|c|d: [{ngan_id, batch_id, banh, kg}]}. Rỗng = kiện nguyên (kien_weight_kg).';

-- ── 2. Helper tính số bành đã phân bổ trên 1 kiện & kiểm tra lô còn chỗ nối tiếp ───────────
CREATE OR REPLACE FUNCTION public.lot_prediction_kien_allocated_banh(
  p_allocs       JSONB,
  p_letter       TEXT,
  p_ngan_id      UUID,
  p_unassign     TEXT[],
  p_max_per_kien INTEGER
) RETURNS INTEGER
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_mpk INTEGER := GREATEST(1, COALESCE(p_max_per_kien, 36));
  v_arr JSONB;
BEGIN
  IF lower(p_letter) = ANY (COALESCE(p_unassign, '{}'::text[])) THEN
    RETURN v_mpk;
  END IF;
  IF p_allocs IS NOT NULL AND jsonb_typeof(p_allocs -> lower(p_letter)) = 'array' THEN
    v_arr := p_allocs -> lower(p_letter);
    IF jsonb_array_length(v_arr) > 0 THEN
      RETURN COALESCE(
        (SELECT SUM(GREATEST(0, COALESCE((e ->> 'banh')::INTEGER, 0))) FROM jsonb_array_elements(v_arr) e),
        0
      );
    END IF;
  END IF;
  IF p_ngan_id IS NOT NULL THEN
    RETURN v_mpk;
  END IF;
  RETURN 0;
END;
$$;

CREATE OR REPLACE FUNCTION public.lot_prediction_has_open_slot(
  p_row          public.lot_prediction_lots,
  p_max_per_kien INTEGER DEFAULT 36
) RETURNS BOOLEAN
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_mpk      INTEGER := GREATEST(1, COALESCE(p_row.max_per_kien, p_max_per_kien, 36));
  v_unassign TEXT[];
BEGIN
  SELECT COALESCE(array_agg(lower(u)), '{}'::text[]) INTO v_unassign
    FROM unnest(COALESCE(p_row.unassignable_kien, '{}'::text[])) u;

  RETURN
    public.lot_prediction_kien_allocated_banh(p_row.kien_allocations, 'a', p_row.kien_a_ngan_id, v_unassign, v_mpk) < v_mpk OR
    public.lot_prediction_kien_allocated_banh(p_row.kien_allocations, 'b', p_row.kien_b_ngan_id, v_unassign, v_mpk) < v_mpk OR
    public.lot_prediction_kien_allocated_banh(p_row.kien_allocations, 'c', p_row.kien_c_ngan_id, v_unassign, v_mpk) < v_mpk OR
    public.lot_prediction_kien_allocated_banh(p_row.kien_allocations, 'd', p_row.kien_d_ngan_id, v_unassign, v_mpk) < v_mpk;
END;
$$;

-- ── 3. Cập nhật lot_prediction_ngans_used_kg tính đúng kg kiện chia bành ────────────────────
CREATE OR REPLACE FUNCTION public.lot_prediction_ngans_used_kg(
  p_factory_id UUID,
  p_ngan_ids   UUID[]
) RETURNS TABLE (
  ngan_id      UUID,
  real_kg      NUMERIC,
  predicted_kg NUMERIC,
  reserved_kg  NUMERIC
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH ids AS (
    SELECT DISTINCT x AS nid FROM unnest(p_ngan_ids) x WHERE x IS NOT NULL
  ),
  rk AS (
    SELECT lt.ngan_id AS nid, SUM(COALESCE(lt.so_kg, 0)) AS kg
    FROM lot_transactions lt
    JOIN lots l ON l.id = lt.lot_id
    WHERE l.factory_id = p_factory_id AND lt.ngan_id IN (SELECT nid FROM ids)
    GROUP BY lt.ngan_id
  ),
  pk_full AS (
    SELECT x.nid, SUM(COALESCE(p.kien_weight_kg, 0)) AS kg
    FROM lot_prediction_lots p
    CROSS JOIN LATERAL (VALUES
      ('a', p.kien_a_ngan_id),
      ('b', p.kien_b_ngan_id),
      ('c', p.kien_c_ngan_id),
      ('d', p.kien_d_ngan_id)
    ) AS x(letter, nid)
    WHERE p.factory_id = p_factory_id
      AND p.trang_thai = 'Dự kiến'
      AND p.real_lot_id IS NULL
      AND x.nid IN (SELECT nid FROM ids)
      AND NOT (
        jsonb_typeof(p.kien_allocations -> x.letter) = 'array'
        AND jsonb_array_length(p.kien_allocations -> x.letter) > 0
      )
    GROUP BY x.nid
  ),
  pk_partial AS (
    SELECT (e ->> 'ngan_id')::UUID AS nid, SUM(COALESCE((e ->> 'kg')::NUMERIC, 0)) AS kg
    FROM lot_prediction_lots p
    CROSS JOIN (VALUES ('a'), ('b'), ('c'), ('d')) AS k(letter)
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE
        WHEN jsonb_typeof(p.kien_allocations -> k.letter) = 'array' THEN p.kien_allocations -> k.letter
        ELSE '[]'::jsonb
      END
    ) e
    WHERE p.factory_id = p_factory_id
      AND p.trang_thai = 'Dự kiến'
      AND p.real_lot_id IS NULL
      AND NULLIF(e ->> 'ngan_id', '')::UUID IN (SELECT nid FROM ids)
    GROUP BY (e ->> 'ngan_id')::UUID
  ),
  dd AS (
    SELECT l.id, l.loai_csr, l.loai_banh,
           product_grade_lo_tron(p_factory_id, l.loai_csr, l.loai_banh) / 4 AS max_per_kien
    FROM lots l
    WHERE l.factory_id = p_factory_id AND l.trang_thai = 'Dở dang'
  ),
  tx AS (
    SELECT lt.lot_id, v.letter, v.val, lt.ngan_id, lt.ngay_nhap, lt.created_at
    FROM lot_transactions lt
    JOIN dd ON dd.id = lt.lot_id
    CROSS JOIN LATERAL (VALUES ('a', lt.kien_a), ('b', lt.kien_b), ('c', lt.kien_c), ('d', lt.kien_d)) AS v(letter, val)
    WHERE COALESCE(v.val, 0) > 0
  ),
  kien AS (
    SELECT dd.id AS lot_id, dd.loai_banh, dd.max_per_kien, k.letter,
           COALESCE((SELECT SUM(t.val) FROM tx t WHERE t.lot_id = dd.id AND t.letter = k.letter), 0) AS sum_banh,
           (SELECT t.ngan_id FROM tx t WHERE t.lot_id = dd.id AND t.letter = k.letter
             ORDER BY t.ngay_nhap DESC NULLS FIRST, t.created_at DESC NULLS FIRST LIMIT 1) AS origin_ngan
    FROM dd
    CROSS JOIN (VALUES ('a'), ('b'), ('c'), ('d')) AS k(letter)
  ),
  res_partial AS (
    SELECT k.origin_ngan AS nid, SUM((k.max_per_kien - k.sum_banh) * COALESCE(k.loai_banh, 0)) AS kg
    FROM kien k
    WHERE k.sum_banh > 0 AND k.sum_banh < k.max_per_kien AND k.origin_ngan IN (SELECT nid FROM ids)
    GROUP BY k.origin_ngan
  ),
  res_planned AS (
    SELECT pn.nid, SUM(COALESCE(p.kien_weight_kg, 0)) AS kg
    FROM kien k
    JOIN lot_prediction_lots p
      ON p.real_lot_id = k.lot_id AND p.factory_id = p_factory_id AND p.trang_thai <> 'Hủy'
    CROSS JOIN LATERAL (SELECT CASE k.letter
        WHEN 'a' THEN p.kien_a_ngan_id WHEN 'b' THEN p.kien_b_ngan_id
        WHEN 'c' THEN p.kien_c_ngan_id WHEN 'd' THEN p.kien_d_ngan_id END AS nid) pn
    WHERE k.sum_banh = 0
      AND pn.nid IN (SELECT nid FROM ids)
      AND NOT (k.letter = ANY (SELECT lower(u) FROM unnest(COALESCE(p.unassignable_kien, '{}'::text[])) u))
    GROUP BY pn.nid
  )
  SELECT ids.nid,
         COALESCE((SELECT kg FROM rk r WHERE r.nid = ids.nid), 0),
         COALESCE((SELECT kg FROM pk_full a WHERE a.nid = ids.nid), 0)
           + COALESCE((SELECT kg FROM pk_partial b WHERE b.nid = ids.nid), 0),
         COALESCE((SELECT kg FROM res_partial a WHERE a.nid = ids.nid), 0)
           + COALESCE((SELECT kg FROM res_planned b WHERE b.nid = ids.nid), 0)
  FROM ids;
$$;

REVOKE ALL ON FUNCTION public.lot_prediction_ngans_used_kg(UUID, UUID[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lot_prediction_ngans_used_kg(UUID, UUID[]) TO service_role;

-- ── 4. create_lot_prediction_batch (hỗ trợ 3 tầng cho Mủ nước + hạn mức 100% QK hồ) ────────
DROP FUNCTION IF EXISTS public.create_lot_prediction_batch(
  UUID, UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, INTEGER, TEXT, UUID,
  NUMERIC, TEXT, INTEGER, TEXT[], INTEGER, BOOLEAN, INTEGER, UUID
);

DROP FUNCTION IF EXISTS public.create_lot_prediction_batch(
  UUID, UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, INTEGER, TEXT, UUID,
  NUMERIC, TEXT, INTEGER, TEXT[], INTEGER, BOOLEAN, INTEGER, UUID, INTEGER, INTEGER
);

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
  v_existing_banh       INTEGER;
  v_need_banh           INTEGER;
  v_take_banh           INTEGER;
  v_take_kg             NUMERIC;
  v_arr                 JSONB;
  v_all_filled          BOOLEAN;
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
      ROUND(p_kien_weight_kg / GREATEST(COALESCE(p_loai_banh, 35), 0.01))::INTEGER,
      36
    )
  );

  -- Mủ nước: dự đoán tối đa 100% QK hồ; Mủ tạp: giữ trần 110%
  v_cap_kg := CASE WHEN v_is_latex THEN COALESCE(v_ngan.tong_kho, 0) ELSE COALESCE(v_ngan.tong_kho, 0) * 1.10 END;

  SELECT COALESCE(u.predicted_kg, 0) INTO v_used_kg_predicted
  FROM lot_prediction_ngans_used_kg(p_factory_id, ARRAY[p_ngan_id]) u;
  v_used_kg_predicted := COALESCE(v_used_kg_predicted, 0);

  v_used_kg := COALESCE(p_existing_real_kg, 0) + v_used_kg_predicted + COALESCE(p_reserved_kg, 0);
  v_available_kg := GREATEST(0, v_cap_kg - v_used_kg);

  -- Tìm lô carry-over còn kiện/bành trống cùng series (loai_csr + loai_banh + suffix + year)
  IF p_continue_lot_id IS NOT NULL AND p_carry_resolution = 'continue' THEN
    SELECT p.* INTO v_pending
    FROM lot_prediction_lots p
    WHERE p.id = p_continue_lot_id
      AND p.factory_id = p_factory_id
      AND p.loai_csr = p_loai_csr
      AND p.loai_banh = p_loai_banh
      AND p.suffix = p_suffix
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
      AND p.loai_csr = p_loai_csr
      AND p.loai_banh = p_loai_banh
      AND p.suffix = p_suffix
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

  SELECT GREATEST(
    COALESCE((SELECT MAX(num) FROM lots
      WHERE factory_id = p_factory_id AND loai_csr = p_loai_csr AND loai_banh = p_loai_banh AND suffix = p_suffix AND year = p_year), 0),
    COALESCE((SELECT MAX(num) FROM lot_prediction_lots
      WHERE factory_id = p_factory_id AND loai_csr = p_loai_csr AND loai_banh = p_loai_banh AND suffix = p_suffix AND year = p_year AND trang_thai <> 'Hủy'), 0)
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

    FOREACH v_letter IN ARRAY ARRAY['a', 'b', 'c', 'd'] LOOP
      v_cur_ngan := CASE v_letter WHEN 'a' THEN v_ka WHEN 'b' THEN v_kb WHEN 'c' THEN v_kc ELSE v_kd END;
      v_existing_banh := public.lot_prediction_kien_allocated_banh(v_allocs, v_letter, v_cur_ngan, v_pending_unassign, v_pending_mpk);
      v_need_banh := GREATEST(0, v_pending_mpk - v_existing_banh);
      CONTINUE WHEN v_need_banh <= 0;

      IF v_is_latex THEN
        v_take_banh := LEAST(v_need_banh, GREATEST(0, FLOOR((v_available_kg + 0.0001) / GREATEST(p_loai_banh, 0.01))::INTEGER));
        EXIT WHEN v_take_banh <= 0;

        IF v_existing_banh = 0 AND v_take_banh = v_pending_mpk THEN
          -- Kiện đầy trọn 1 hồ
          v_take_kg := LEAST(v_available_kg, v_pending.kien_weight_kg);
          CASE v_letter
            WHEN 'a' THEN v_ka := p_ngan_id; v_ba := v_batch_id;
            WHEN 'b' THEN v_kb := p_ngan_id; v_bb := v_batch_id;
            WHEN 'c' THEN v_kc := p_ngan_id; v_bc := v_batch_id;
            ELSE v_kd := p_ngan_id; v_bd := v_batch_id;
          END CASE;
          v_available_kg := GREATEST(0, v_available_kg - v_take_kg);
        ELSE
          -- Kiện chia bành (nối phần còn thiếu hoặc lấy 1 phần bành của kiện mới)
          v_take_kg := ROUND(v_take_banh * p_loai_banh, 2);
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
        -- Mủ tạp: giữ nguyên logic kiện nguyên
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

    v_all_filled :=
      public.lot_prediction_kien_allocated_banh(v_allocs, 'a', v_ka, v_pending_unassign, v_pending_mpk) >= v_pending_mpk AND
      public.lot_prediction_kien_allocated_banh(v_allocs, 'b', v_kb, v_pending_unassign, v_pending_mpk) >= v_pending_mpk AND
      public.lot_prediction_kien_allocated_banh(v_allocs, 'c', v_kc, v_pending_unassign, v_pending_mpk) >= v_pending_mpk AND
      public.lot_prediction_kien_allocated_banh(v_allocs, 'd', v_kd, v_pending_unassign, v_pending_mpk) >= v_pending_mpk;

    UPDATE lot_prediction_lots SET
      kien_a_ngan_id = v_ka, kien_b_ngan_id = v_kb, kien_c_ngan_id = v_kc, kien_d_ngan_id = v_kd,
      kien_a_batch_id = v_ba, kien_b_batch_id = v_bb, kien_c_batch_id = v_bc, kien_d_batch_id = v_bd,
      kien_allocations = v_allocs,
      max_per_kien = v_pending_mpk,
      carry_over_status = CASE WHEN v_all_filled THEN 'continued' ELSE 'pending' END,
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
  v_n_max := FLOOR((v_available_kg + 0.0001) / v_lot_weight_kg)::INTEGER;
  v_n := LEAST(COALESCE(p_requested_lot_count, v_n_max), v_n_max);
  IF v_n < 0 THEN v_n := 0; END IF;

  v_i := 0;
  WHILE v_i < v_n LOOP
    v_ma_lo := CASE WHEN p_suffix = '' THEN (v_fresh_start_num + v_i) || '/' || p_year
                     ELSE (v_fresh_start_num + v_i) || p_suffix || '/' || p_year END;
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

  -- Tầng 2 (Kiện lẻ 0-3) + Tầng 3 (Bành lẻ 0..max_per_kien-1 cho Mủ nước)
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
        GREATEST(0, FLOOR((v_after_kien_kg + 0.0001) / GREATEST(p_loai_banh, 0.01))::INTEGER)
      );
      IF p_requested_trailing_banh IS NOT NULL THEN
        v_leftover_banh_count := LEAST(GREATEST(p_requested_trailing_banh, 0), v_leftover_banh_count);
      END IF;
    END IF;

    IF v_leftover_kien_count >= 1 OR v_leftover_banh_count >= 1 THEN
      v_ma_lo := CASE WHEN p_suffix = '' THEN (v_fresh_start_num + v_n) || '/' || p_year
                       ELSE (v_fresh_start_num + v_n) || p_suffix || '/' || p_year END;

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
              'kg', ROUND(v_leftover_banh_count * p_loai_banh, 2)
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

-- ── 5. submit_confirm_draft_batch: tôn trọng kien_allocations khi 1 kiện chia bành 2 hồ ────
CREATE OR REPLACE FUNCTION public.submit_confirm_draft_batch(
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
  v_plan_allocs      JSONB;
  v_in_allocs        BOOLEAN;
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
      v_plan_allocs := NULL;
      SELECT CASE v_draft.kien
          WHEN 'A' THEN p.kien_a_ngan_id WHEN 'B' THEN p.kien_b_ngan_id
          WHEN 'C' THEN p.kien_c_ngan_id WHEN 'D' THEN p.kien_d_ngan_id END,
        p.kien_allocations -> lower(v_draft.kien)
        INTO v_plan_ngan, v_plan_allocs
        FROM lot_prediction_lots p
        WHERE p.factory_id = v_draft.factory_id
          AND lower(trim(p.ma_lo)) = lower(trim(v_draft.ma_lo))
          AND lower(trim(p.loai_csr)) = lower(trim(COALESCE(v_draft.loai_csr, '')))
          AND p.trang_thai <> 'Hủy'
        LIMIT 1;

      v_in_allocs := false;
      IF jsonb_typeof(v_plan_allocs) = 'array' AND jsonb_array_length(v_plan_allocs) > 0 THEN
        SELECT EXISTS (
          SELECT 1 FROM jsonb_array_elements(v_plan_allocs) e
          WHERE NULLIF(e ->> 'ngan_id', '')::UUID = v_draft_ngan
        ) INTO v_in_allocs;
      END IF;

      IF NOT v_in_allocs AND v_plan_ngan IS NOT NULL AND v_plan_ngan IS DISTINCT FROM v_draft_ngan THEN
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

REVOKE ALL ON FUNCTION public.submit_confirm_draft_batch(UUID[], UUID, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_confirm_draft_batch(UUID[], UUID, JSONB) TO service_role;
