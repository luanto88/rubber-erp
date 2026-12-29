-- =============================================================================
-- Migration 20261288: Chuẩn hóa khối lượng bành 33.33 kg = 100/3 kg
-- =============================================================================
-- Quy ước ngành cao su:
--   - Loại bành lưu DB / hiển thị nhãn vẫn là 33.33 (33,33).
--   - Khối lượng thực là 100/3 kg/bành:
--       3 bành   =   100.00 kg
--      30 bành   = 1,000.00 kg (1.0 tấn)
--      36 bành   = 1,200.00 kg (1 kiện)
--     144 bành   = 4,800.00 kg (1 lô)
--       1 bành   =    33.33 kg
--       2 bành   =    66.67 kg
-- Chạy tay trên Supabase SQL Editor. Idempotent (chạy lại an toàn).
-- =============================================================================

-- ── 0. Hai helper thuần (IMMUTABLE) dùng chung cho các RPC ───────────────────
CREATE OR REPLACE FUNCTION public.product_effective_banh_kg(p_loai_banh NUMERIC)
RETURNS NUMERIC
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN round(coalesce(p_loai_banh, 0), 2) = 33.33 THEN (100.0 / 3.0)
    ELSE coalesce(p_loai_banh, 0)
  END;
$$;

CREATE OR REPLACE FUNCTION public.product_banh_weight_kg(p_so_banh NUMERIC, p_loai_banh NUMERIC)
RETURNS NUMERIC
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_so_banh IS NULL OR p_loai_banh IS NULL OR p_so_banh = 0 OR p_loai_banh = 0 THEN 0::numeric
    WHEN round(p_loai_banh, 2) = 33.33 THEN round((p_so_banh * 100.0) / 3.0, 2)
    ELSE round(p_so_banh * p_loai_banh, 2)
  END;
$$;

GRANT EXECUTE ON FUNCTION public.product_effective_banh_kg(NUMERIC) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.product_banh_weight_kg(NUMERIC, NUMERIC) TO authenticated, service_role;

-- ── 1. submit_confirm_draft_batch (bản gốc: 20261270_fixes_after_test_f09.sql) ─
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
  v_draft                 RECORD;
  v_match                 TEXT[];
  v_num                   INTEGER;
  v_suffix                TEXT;
  v_year                  TEXT;
  v_lot_id                UUID;
  v_lot_status            TEXT;
  v_lot_csr               TEXT;
  v_lot_banh              NUMERIC;
  v_lot_boc               TEXT;
  v_lot_ghi_chu_quet      TEXT;
  v_max_per_kien          INTEGER;
  v_so_kg                 NUMERIC;
  v_existing_banh         NUMERIC;
  v_existing_banh_on_ngan NUMERIC;
  v_ngan_tong_kho         NUMERIC;
  v_ngan_trang_thai       TEXT;
  v_ngan_ma               TEXT;
  v_ngan_la_ho            BOOLEAN;
  v_existing_real_kg      NUMERIC;
  v_cap_kg                NUMERIC;
  v_existing_boc          TEXT;
  v_existing_pallet       TEXT[];
  v_touched_lots          UUID[] := '{}';
  v_dup_count             INTEGER;
  v_actor_role            TEXT;
  v_touched_ngans         UUID[] := '{}';
  v_ngan_id               UUID;
  v_nap                   JSONB;
  v_pred_id               UUID;
  v_plan_ngan             UUID;
  v_plan_allocs           JSONB;
  v_pred_allocs_all       JSONB;
  v_in_allocs             BOOLEAN;
  v_alloc_banh_for_ngan   INTEGER;
  v_from_ngan             UUID;
  v_draft_ngan            UUID;
  v_note_text             TEXT;
  v_new_arr               JSONB;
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
    SELECT * FROM product_confirm_drafts WHERE id = ANY(p_draft_ids) ORDER BY created_at ASC, id ASC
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
    v_note_text := NULLIF(btrim(COALESCE(v_draft.ghi_chu_quet, '')), '');

    v_lot_id := NULL;
    v_lot_status := NULL;
    v_lot_csr := NULL;
    v_lot_banh := NULL;
    v_lot_boc := NULL;
    v_lot_ghi_chu_quet := NULL;
    SELECT l.id, l.trang_thai, l.loai_csr, l.loai_banh, l.boc, l.ghi_chu_quet
      INTO v_lot_id, v_lot_status, v_lot_csr, v_lot_banh, v_lot_boc, v_lot_ghi_chu_quet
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

    v_pred_id := NULL;
    v_plan_ngan := NULL;
    v_plan_allocs := NULL;
    v_pred_allocs_all := NULL;
    SELECT p.id,
      CASE v_draft.kien
        WHEN 'A' THEN p.kien_a_ngan_id WHEN 'B' THEN p.kien_b_ngan_id
        WHEN 'C' THEN p.kien_c_ngan_id WHEN 'D' THEN p.kien_d_ngan_id END,
      p.kien_allocations -> lower(v_draft.kien),
      COALESCE(p.kien_allocations, '{}'::jsonb)
      INTO v_pred_id, v_plan_ngan, v_plan_allocs, v_pred_allocs_all
      FROM lot_prediction_lots p
      WHERE p.factory_id = v_draft.factory_id
        AND lower(trim(p.ma_lo)) = lower(trim(v_draft.ma_lo))
        AND lower(trim(p.loai_csr)) = lower(trim(COALESCE(v_draft.loai_csr, '')))
        AND p.trang_thai <> 'Hủy'
      ORDER BY p.created_at DESC
      LIMIT 1;

    v_in_allocs := false;
    v_alloc_banh_for_ngan := NULL;
    IF jsonb_typeof(v_plan_allocs) = 'array' AND jsonb_array_length(v_plan_allocs) > 0 THEN
      SELECT EXISTS (
        SELECT 1 FROM jsonb_array_elements(v_plan_allocs) e
        WHERE NULLIF(e ->> 'ngan_id', '')::UUID = v_draft_ngan
      ) INTO v_in_allocs;

      IF v_in_allocs THEN
        SELECT COALESCE(SUM(GREATEST(0, COALESCE((e ->> 'banh')::INTEGER, 0))), 0)
          INTO v_alloc_banh_for_ngan
          FROM jsonb_array_elements(v_plan_allocs) e
          WHERE NULLIF(e ->> 'ngan_id', '')::UUID = v_draft_ngan;
      END IF;
    END IF;

    IF v_existing_banh = 0 AND NOT COALESCE(v_draft.is_tank_split, false) THEN
      IF NOT v_in_allocs AND v_plan_ngan IS NOT NULL AND v_plan_ngan IS DISTINCT FROM v_draft_ngan THEN
        PERFORM 1 FROM ngans WHERE id = v_plan_ngan FOR UPDATE;
        UPDATE product_confirm_drafts pcu SET ngan_id = v_plan_ngan WHERE pcu.id = v_draft.id;
        v_from_ngan := v_draft_ngan;
        v_draft_ngan := v_plan_ngan;
        IF jsonb_typeof(v_plan_allocs) = 'array' AND jsonb_array_length(v_plan_allocs) > 0 THEN
          SELECT COALESCE(SUM(GREATEST(0, COALESCE((e ->> 'banh')::INTEGER, 0))), 0)
            INTO v_alloc_banh_for_ngan
            FROM jsonb_array_elements(v_plan_allocs) e
            WHERE NULLIF(e ->> 'ngan_id', '')::UUID = v_draft_ngan;
          IF v_alloc_banh_for_ngan = 0 THEN v_alloc_banh_for_ngan := NULL; END IF;
        END IF;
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
        tong_banh, tong_kg, trang_thai, ghi_chu, ghi_chu_quet, day_chuyen, boc, tham, pallet, chi_thi
      ) VALUES (
        v_draft.factory_id, v_draft.ma_lo, v_num, v_suffix, v_year, v_draft.ngay_sx, v_draft.ca,
        v_draft_ngan, v_draft.loai_csr, v_draft.loai_banh, 0, 0, 'Dở dang', v_draft.ghi_chu,
        v_note_text, v_draft.day_chuyen, v_draft.boc, v_draft.tham, v_draft.pallet, v_draft.chi_thi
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

      IF v_note_text IS NOT NULL THEN
        IF NULLIF(btrim(COALESCE(v_lot_ghi_chu_quet, '')), '') IS NULL THEN
          UPDATE lots SET ghi_chu_quet = v_note_text WHERE id = v_lot_id;
        ELSIF position(lower(v_note_text) IN lower(v_lot_ghi_chu_quet)) = 0 THEN
          UPDATE lots SET ghi_chu_quet = v_lot_ghi_chu_quet || '; ' || v_note_text WHERE id = v_lot_id;
        END IF;
      END IF;
    END IF;

    SELECT (elem->>'max_per_kien')::INTEGER INTO v_max_per_kien
      FROM jsonb_array_elements(p_recomputed) elem
      WHERE (elem->>'draft_id')::UUID = v_draft.id;
    IF v_max_per_kien IS NULL THEN
      RAISE EXCEPTION 'Thiếu dữ liệu tính toán cho nháp %.', v_draft.id;
    END IF;
    v_so_kg := public.product_banh_weight_kg(v_draft.so_banh, v_draft.loai_banh);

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
    v_ngan_la_ho := false;
    SELECT tong_kho, trang_thai, ma_ngan, COALESCE(la_ho, false)
      INTO v_ngan_tong_kho, v_ngan_trang_thai, v_ngan_ma, v_ngan_la_ho
      FROM ngans WHERE id = v_draft_ngan AND factory_id = v_draft.factory_id;
    IF v_ngan_tong_kho IS NULL AND v_ngan_ma IS NULL THEN
      RAISE EXCEPTION 'Không tìm thấy ngăn nguồn cho lô % kiện %.', v_draft.ma_lo, v_draft.kien;
    END IF;
    IF v_ngan_trang_thai NOT IN ('Chờ sản xuất', 'Đang sản xuất') AND v_actor_role IS DISTINCT FROM 'admin' THEN
      RAISE EXCEPTION 'Ngăn % đang ở trạng thái "%" — không nhận thành phẩm (lô % kiện %). Báo quản trị viên mở lại ngăn.',
        v_ngan_ma, v_ngan_trang_thai, v_draft.ma_lo, v_draft.kien;
    END IF;

    IF v_ngan_la_ho AND v_alloc_banh_for_ngan IS NOT NULL THEN
      SELECT COALESCE(SUM(
        CASE v_draft.kien
          WHEN 'A' THEN ltk.kien_a WHEN 'B' THEN ltk.kien_b WHEN 'C' THEN ltk.kien_c WHEN 'D' THEN ltk.kien_d
        END
      ), 0) INTO v_existing_banh_on_ngan
      FROM lot_transactions ltk
      WHERE ltk.lot_id = v_lot_id AND ltk.ngan_id = v_draft_ngan;

      IF v_existing_banh_on_ngan + v_draft.so_banh > v_alloc_banh_for_ngan THEN
        RAISE EXCEPTION 'Hồ % chỉ được dự kiến tối đa % bành cho kiện % lô % (đã ghi %, thêm % sẽ vượt dự kiến).',
          v_ngan_ma, v_alloc_banh_for_ngan, v_draft.kien, v_draft.ma_lo, v_existing_banh_on_ngan, v_draft.so_banh;
      END IF;
    END IF;

    SELECT COALESCE(SUM(lt.so_kg), 0) INTO v_existing_real_kg
      FROM lot_transactions lt JOIN lots l ON l.id = lt.lot_id
      WHERE lt.ngan_id = v_draft_ngan AND l.factory_id = v_draft.factory_id;

    IF v_ngan_la_ho THEN
      -- 2026-12-13: Mủ nước nới trần 105% quy khô hồ (QK chỉ là ước tính).
      v_cap_kg := COALESCE(v_ngan_tong_kho, 0) * 1.05;
      IF v_existing_real_kg + v_so_kg > v_cap_kg + 0.01 THEN
        RAISE EXCEPTION 'Hồ % sẽ vượt quá 105%% quy khô hồ (% / % kg) sau khi gửi lô % kiện % — vui lòng kiểm tra lại hoặc tách hồ.',
          v_ngan_ma, ROUND(v_existing_real_kg + v_so_kg), ROUND(v_cap_kg), v_draft.ma_lo, v_draft.kien;
      END IF;
    ELSE
      v_cap_kg := COALESCE(v_ngan_tong_kho, 0) * 1.1;
      IF v_existing_real_kg + v_so_kg > v_cap_kg + 0.01 THEN
        RAISE EXCEPTION 'Ngăn % sẽ vượt quá 110%% sau khi gửi lô % kiện % — vui lòng kiểm tra lại.', v_ngan_ma, v_draft.ma_lo, v_draft.kien;
      END IF;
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

    INSERT INTO lot_transactions (lot_id, ngan_id, ca, ngay_nhap, kien_a, kien_b, kien_c, kien_d, so_banh, so_kg, created_by, boc, pallet, chi_thi, nap, quet_luc, ghi_chu_quet)
    VALUES (
      v_lot_id, v_draft_ngan, v_draft.ca, v_draft.ngay_sx,
      CASE WHEN v_draft.kien = 'A' THEN v_draft.so_banh ELSE 0 END,
      CASE WHEN v_draft.kien = 'B' THEN v_draft.so_banh ELSE 0 END,
      CASE WHEN v_draft.kien = 'C' THEN v_draft.so_banh ELSE 0 END,
      CASE WHEN v_draft.kien = 'D' THEN v_draft.so_banh ELSE 0 END,
      v_draft.so_banh, v_so_kg, v_draft.created_by, v_draft.boc, v_draft.pallet, v_draft.chi_thi, v_nap, v_draft.created_at, v_note_text
    );

    -- Đồng bộ phần tách hồ sang lot_prediction_lots.kien_allocations để dự đoán hồ tiếp theo không trừ đúp
    IF v_ngan_la_ho AND v_pred_id IS NOT NULL AND NOT v_in_allocs
       AND (COALESCE(v_draft.is_tank_split, false) OR (jsonb_typeof(v_plan_allocs) = 'array' AND jsonb_array_length(v_plan_allocs) > 0)) THEN
      v_new_arr := CASE
        WHEN jsonb_typeof(v_plan_allocs) = 'array' THEN v_plan_allocs
        ELSE '[]'::jsonb
      END;
      v_new_arr := v_new_arr || jsonb_build_array(
        jsonb_build_object(
          'ngan_id', v_draft_ngan,
          'batch_id', NULL,
          'banh', v_draft.so_banh,
          'kg', v_so_kg,
          'from_split', true
        )
      );
      UPDATE lot_prediction_lots
      SET kien_allocations = jsonb_set(COALESCE(kien_allocations, '{}'::jsonb), ARRAY[lower(v_draft.kien)], v_new_arr, true),
          real_lot_id = COALESCE(real_lot_id, v_lot_id)
      WHERE id = v_pred_id;
    END IF;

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

-- ── 2. create_lot_prediction_batch (bản gốc: 20261270_fixes_after_test_f09.sql) ─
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

-- ── 3. admin_update_lot_transaction (bản gốc: 20261118_lot_nap.sql) ──────────
CREATE OR REPLACE FUNCTION admin_update_lot_transaction(
  p_tx_id         UUID,
  p_kien_a        INTEGER,
  p_kien_b        INTEGER,
  p_kien_c        INTEGER,
  p_kien_d        INTEGER,
  p_ngan_id       UUID,
  p_ca            TEXT,
  p_ngay_nhap     DATE,
  p_boc           TEXT,
  p_pallet        TEXT[],
  p_chi_thi       TEXT,
  p_max_per_kien  INTEGER,
  p_actor_id      UUID,
  p_ly_do         TEXT,
  p_nap           JSONB DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tx            RECORD;
  v_lot           RECORD;
  v_actor         RECORD;
  v_new           INTEGER[];
  v_letters       TEXT[] := ARRAY['A', 'B', 'C', 'D'];
  v_i             INTEGER;
  v_other         INTEGER;
  v_assigned      NUMERIC;
  v_total_after   INTEGER;
  v_so_banh       INTEGER;
  v_so_kg         NUMERIC;
  v_ngan_status   TEXT;
  v_ngan_tong_kho NUMERIC;
  v_real_kg       NUMERIC;
  v_has_qc        BOOLEAN;
  v_boc_changed   BOOLEAN;
  v_boc_uniform   BOOLEAN;
  v_new_boc       TEXT;
  v_truoc         JSONB;
  v_nap           JSONB;
BEGIN
  IF p_ly_do IS NULL OR btrim(p_ly_do) = '' THEN
    RAISE EXCEPTION 'Vui lòng nhập lý do sửa.';
  END IF;

  SELECT pr.role, pr.status, pr.factory_id INTO v_actor FROM profiles pr WHERE pr.id = p_actor_id;
  IF v_actor.role IS DISTINCT FROM 'admin' OR v_actor.status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'Chỉ admin được sửa giao dịch thành phẩm đã gửi.';
  END IF;

  SELECT lt.* INTO v_tx FROM lot_transactions lt WHERE lt.id = p_tx_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Không tìm thấy giao dịch cần sửa.';
  END IF;

  SELECT l.* INTO v_lot FROM lots l WHERE l.id = v_tx.lot_id;
  IF NOT FOUND OR v_lot.factory_id IS DISTINCT FROM v_actor.factory_id THEN
    RAISE EXCEPTION 'Giao dịch không thuộc nhà máy hiện tại.';
  END IF;

  -- Cùng khóa với submit_confirm_draft_batch / swap_predicted_kien_ngan.
  PERFORM pg_advisory_xact_lock(hashtext(v_lot.factory_id::text || ':' || v_lot.ma_lo));
  PERFORM 1 FROM lots l WHERE l.id = v_lot.id FOR UPDATE;
  SELECT lt.* INTO v_tx FROM lot_transactions lt WHERE lt.id = p_tx_id FOR UPDATE;
  PERFORM 1 FROM ngans n
    WHERE n.id IN (v_tx.ngan_id, p_ngan_id) ORDER BY n.id FOR UPDATE;

  -- Khóa ca: kiểm cả nguồn lẫn đích (hiện chỉ admin gọi được nên luôn qua — giữ để an toàn).
  IF v_actor.role IS DISTINCT FROM 'admin' AND (
       public.product_shift_is_locked(v_lot.factory_id, v_tx.ngay_nhap, v_tx.ca)
    OR public.product_shift_is_locked(v_lot.factory_id, p_ngay_nhap, p_ca)
  ) THEN
    RAISE EXCEPTION 'Ca sản xuất đã được duyệt & khóa, không thể sửa.';
  END IF;

  -- Lô đã Xuất hàng VÀ đã có kết quả kiểm nghiệm → chặn cả admin (mirror luật hiện hành).
  IF v_lot.trang_thai = 'Xuất hàng' THEN
    SELECT EXISTS (
      SELECT 1 FROM qc_results q
      WHERE q.factory_id = v_lot.factory_id AND (q.lot_id = v_lot.id OR q.ma_lo = v_lot.ma_lo)
    ) INTO v_has_qc;
    IF v_has_qc THEN
      RAISE EXCEPTION 'Lô % đã Xuất hàng và đã có phiếu kiểm nghiệm, không thể sửa.', v_lot.ma_lo;
    END IF;
  END IF;

  v_new := ARRAY[COALESCE(p_kien_a, 0), COALESCE(p_kien_b, 0), COALESCE(p_kien_c, 0), COALESCE(p_kien_d, 0)];
  IF v_new[1] < 0 OR v_new[2] < 0 OR v_new[3] < 0 OR v_new[4] < 0 THEN
    RAISE EXCEPTION 'Số bành không được âm.';
  END IF;
  v_so_banh := v_new[1] + v_new[2] + v_new[3] + v_new[4];
  IF v_so_banh <= 0 THEN
    RAISE EXCEPTION 'Số bành phải lớn hơn 0.';
  END IF;
  IF p_max_per_kien IS NULL OR p_max_per_kien <= 0 THEN
    RAISE EXCEPTION 'Thiếu số bành tối đa mỗi kiện.';
  END IF;

  FOR v_i IN 1..4 LOOP
    SELECT COALESCE(SUM(CASE v_i
        WHEN 1 THEN lt.kien_a WHEN 2 THEN lt.kien_b WHEN 3 THEN lt.kien_c WHEN 4 THEN lt.kien_d END), 0)
      INTO v_other
      FROM lot_transactions lt
      WHERE lt.lot_id = v_lot.id AND lt.id <> p_tx_id;
    v_total_after := v_other + v_new[v_i];

    IF v_new[v_i] > 0 AND v_total_after > p_max_per_kien THEN
      RAISE EXCEPTION 'Kiện % của lô % sẽ vượt quá % bành (các giao dịch khác đã có % bành).',
        v_letters[v_i], v_lot.ma_lo, p_max_per_kien, v_other;
    END IF;

    SELECT COALESCE(SUM(COALESCE(NULLIF(a ->> ('kien_' || lower(v_letters[v_i])), '')::NUMERIC, 0)), 0)
      INTO v_assigned
      FROM export_orders eo
      -- Guard kiểu: 1 đơn có assignments không phải mảng không được làm hỏng mọi lần sửa.
      CROSS JOIN LATERAL jsonb_array_elements(
        CASE WHEN jsonb_typeof(eo.assignments) = 'array' THEN eo.assignments ELSE '[]'::jsonb END
      ) a
      WHERE eo.factory_id = v_lot.factory_id
        -- Đơn cũ có thể trỏ lô bằng mã lô với lot_id cũ (lô bị tạo lại) — khớp cả hai.
        AND (a ->> 'lot_id' = v_lot.id::text
             OR lower(btrim(COALESCE(a ->> 'ma_lo', ''))) = lower(btrim(v_lot.ma_lo)));
    IF v_total_after < v_assigned THEN
      RAISE EXCEPTION 'Kiện % của lô % đã gán % bành vào đơn xuất — không thể giảm còn % bành.',
        v_letters[v_i], v_lot.ma_lo, v_assigned, v_total_after;
    END IF;
  END LOOP;

  v_so_kg := public.product_banh_weight_kg(v_so_banh, v_lot.loai_banh);

  -- Ngăn đích.
  SELECT n.trang_thai, n.tong_kho INTO v_ngan_status, v_ngan_tong_kho
    FROM ngans n WHERE n.id = p_ngan_id AND n.factory_id = v_lot.factory_id;
  IF v_ngan_status IS NULL THEN
    RAISE EXCEPTION 'Không tìm thấy ngăn nguồn được chọn.';
  END IF;
  IF p_ngan_id IS DISTINCT FROM v_tx.ngan_id AND v_ngan_status IN ('Đang nhận', 'Đóng') THEN
    RAISE EXCEPTION 'Ngăn đích đang ở trạng thái "%", không nhận thành phẩm.', v_ngan_status;
  END IF;
  SELECT COALESCE(SUM(lt.so_kg), 0) INTO v_real_kg
    FROM lot_transactions lt JOIN lots l ON l.id = lt.lot_id
    WHERE lt.ngan_id = p_ngan_id AND l.factory_id = v_lot.factory_id AND lt.id <> p_tx_id;
  IF v_real_kg + v_so_kg > COALESCE(v_ngan_tong_kho, 0) * 1.1 + 0.01 THEN
    RAISE EXCEPTION 'Ngăn đích sẽ vượt quá 110%% sau khi sửa — kiểm tra lại số bành hoặc chọn ngăn khác.';
  END IF;

  v_truoc := jsonb_build_object(
    'ngan_id', v_tx.ngan_id, 'ca', v_tx.ca, 'ngay_nhap', v_tx.ngay_nhap,
    'kien_a', v_tx.kien_a, 'kien_b', v_tx.kien_b, 'kien_c', v_tx.kien_c, 'kien_d', v_tx.kien_d,
    'so_banh', v_tx.so_banh, 'so_kg', v_tx.so_kg, 'boc', v_tx.boc, 'pallet', to_jsonb(v_tx.pallet),
    'chi_thi', v_tx.chi_thi, 'lot_boc', v_lot.boc, 'lot_trang_thai', v_lot.trang_thai,
    'nap', COALESCE(v_tx.nap, '{}'::jsonb)
  );

  -- GĐ3B: p_nap NULL = giữ nắp cũ (code cũ không truyền). Luôn lọc theo kiện còn bành + pallet cần nắp.
  v_nap := lot_nap_sanitize(v_lot.factory_id, COALESCE(p_nap, v_tx.nap, '{}'::jsonb), v_new, p_pallet);

  UPDATE lot_transactions lt SET
    ngan_id   = p_ngan_id,
    ca        = p_ca,
    ngay_nhap = p_ngay_nhap,
    kien_a    = v_new[1],
    kien_b    = v_new[2],
    kien_c    = v_new[3],
    kien_d    = v_new[4],
    so_banh   = v_so_banh,
    so_kg     = v_so_kg,
    boc       = COALESCE(NULLIF(btrim(p_boc), ''), lt.boc),
    pallet    = p_pallet,
    chi_thi   = NULLIF(btrim(COALESCE(p_chi_thi, '')), ''),
    nap       = v_nap
  WHERE lt.id = p_tx_id;

  -- Đổi bọc. Sau "Thay bọc tròn kiện" một lô có thể có kiện khác bọc — CHỈ lan ra toàn lô (+ dự đoán
  -- + nháp) khi lô đang đồng nhất 1 bọc; lô đã nhiều bọc thì chỉ đổi đúng giao dịch này, không xoá
  -- bọc riêng của các kiện khác (bug 2026-09-29).
  v_new_boc := NULLIF(btrim(p_boc), '');
  v_boc_changed := v_new_boc IS NOT NULL AND v_new_boc IS DISTINCT FROM COALESCE(v_tx.boc, v_lot.boc);
  SELECT NOT EXISTS (
    SELECT 1 FROM lot_transactions lt
    WHERE lt.lot_id = v_lot.id AND lt.id <> p_tx_id
      AND COALESCE(lt.boc, v_lot.boc) IS DISTINCT FROM COALESCE(v_tx.boc, v_lot.boc)
  ) INTO v_boc_uniform;
  IF v_boc_changed AND v_boc_uniform THEN
    UPDATE lot_transactions lt SET boc = btrim(p_boc) WHERE lt.lot_id = v_lot.id;
    UPDATE lots l SET boc = btrim(p_boc) WHERE l.id = v_lot.id;
    UPDATE lot_prediction_lots lp SET boc = btrim(p_boc)
      WHERE lp.factory_id = v_lot.factory_id AND lp.ma_lo = v_lot.ma_lo AND lp.trang_thai <> 'Hủy';
    UPDATE product_confirm_drafts d SET boc = btrim(p_boc)
      WHERE d.factory_id = v_lot.factory_id AND d.ma_lo = v_lot.ma_lo;
  END IF;

  -- Đổi ngăn → kế hoạch dự đoán của các kiện có bành trong dòng này đi theo.
  IF p_ngan_id IS DISTINCT FROM v_tx.ngan_id THEN
    UPDATE lot_prediction_lots lp SET
      kien_a_ngan_id = CASE WHEN v_new[1] > 0 THEN p_ngan_id ELSE lp.kien_a_ngan_id END,
      kien_b_ngan_id = CASE WHEN v_new[2] > 0 THEN p_ngan_id ELSE lp.kien_b_ngan_id END,
      kien_c_ngan_id = CASE WHEN v_new[3] > 0 THEN p_ngan_id ELSE lp.kien_c_ngan_id END,
      kien_d_ngan_id = CASE WHEN v_new[4] > 0 THEN p_ngan_id ELSE lp.kien_d_ngan_id END
    WHERE lp.factory_id = v_lot.factory_id AND lp.ma_lo = v_lot.ma_lo AND lp.trang_thai <> 'Hủy';
  END IF;

  PERFORM sync_lot_master_snapshot(v_lot.id);

  PERFORM sync_ngan_production_status(p_ngan_id);
  IF v_tx.ngan_id IS NOT NULL AND v_tx.ngan_id IS DISTINCT FROM p_ngan_id THEN
    PERFORM sync_ngan_production_status(v_tx.ngan_id);
  END IF;

  INSERT INTO lot_admin_edits (factory_id, lot_id, transaction_id, loai, actor_id, ly_do, truoc, sau)
  VALUES (
    v_lot.factory_id, v_lot.id, p_tx_id, 'sua_giao_dich', p_actor_id, btrim(p_ly_do), v_truoc,
    jsonb_build_object(
      'ngan_id', p_ngan_id, 'ca', p_ca, 'ngay_nhap', p_ngay_nhap,
      'kien_a', v_new[1], 'kien_b', v_new[2], 'kien_c', v_new[3], 'kien_d', v_new[4],
      'so_banh', v_so_banh, 'so_kg', v_so_kg,
      'boc', CASE WHEN v_boc_changed THEN btrim(p_boc) ELSE COALESCE(v_tx.boc, v_lot.boc) END,
      'pallet', to_jsonb(p_pallet), 'chi_thi', p_chi_thi,
      'boc_lan_ca_lo', v_boc_changed AND v_boc_uniform,
      'nap', v_nap
    )
  );

  RETURN jsonb_build_object('lot_id', v_lot.id, 'old_ngan_id', v_tx.ngan_id, 'new_ngan_id', p_ngan_id);
END;
$$;

REVOKE ALL ON FUNCTION admin_update_lot_transaction(
  UUID, INTEGER, INTEGER, INTEGER, INTEGER, UUID, TEXT, DATE, TEXT, TEXT[], TEXT, INTEGER, UUID, TEXT, JSONB
) FROM PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION admin_update_lot_transaction(
  UUID, INTEGER, INTEGER, INTEGER, INTEGER, UUID, TEXT, DATE, TEXT, TEXT[], TEXT, INTEGER, UUID, TEXT, JSONB
) TO service_role;

-- ── 4. dryer_commit (bản gốc: 20261284_dryer_lot_key.sql) ────────────────────
create or replace function public.dryer_commit(p_session_id uuid, p_version integer, p_actor uuid, p jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_s       dryer_sessions;
  v_role    text;
  v_x       jsonb;
  v_draft   product_confirm_drafts;
  v_tx      lot_transactions;
  v_ids     uuid[];
  v_lot     uuid;
  v_tx_id   uuid;
  v_kien    text;
  v_keep    integer;
  v_n       integer;
  v_kg      numeric;
  v_lots    uuid[] := '{}';
  v_sent    jsonb := '[]'::jsonb;
begin
  select * into v_s from dryer_sessions where id = p_session_id for update;
  if not found then raise exception 'Không tìm thấy phiên lò sấy.'; end if;
  select role into v_role from profiles where id = p_actor and factory_id = v_s.factory_id and status = 'active';
  if not found then raise exception 'Tài khoản không thuộc nhà máy này hoặc đã khoá.'; end if;

  -- Mất mạng gửi lại: đã ghi rồi thì thôi
  if exists (select 1 from dryer_events where session_id = v_s.id and client_id = (p ->> 'clientId')::uuid) then
    return jsonb_build_object('replay', true, 'version', v_s.version, 'sent', '[]'::jsonb);
  end if;
  if v_s.trang_thai <> 'dang_chay' then raise exception 'Phiên lò đã tắt.'; end if;
  if v_s.version <> p_version then
    raise exception 'DRYER_VERSION: Lò vừa được người khác cập nhật (bản %).', v_s.version;
  end if;
  if dryer_ts((p ->> 'clientAt')::numeric) > now() + interval '1 minute' then
    raise exception 'Giờ thao tác ở tương lai — kiểm tra đồng hồ thiết bị.';
  end if;

  perform set_config('dryer.in_commit', '1', true);

  -- Kiện vừa quét: gắn nháp vào lò
  for v_x in select value from jsonb_array_elements(p -> 'attach') loop
    update product_confirm_drafts d set dryer_session_id = v_s.id
      where d.id = (v_x #>> '{}')::uuid and d.factory_id = v_s.factory_id and d.dryer_session_id is null
        and coalesce(d.day_chuyen, v_s.day_chuyen) = v_s.day_chuyen;
    if not found then raise exception 'Kiện quét không còn ở nháp, khác dây chuyền hoặc đã ở lò.'; end if;
  end loop;

  -- Xoá kiện quét dư (kèm nháp)
  for v_x in select value from jsonb_array_elements(p -> 'deleted') loop
    delete from dryer_kiens where id = (v_x #>> '{}')::uuid and session_id = v_s.id and sent_at is null;
    if not found then raise exception 'Kiện cần xoá không còn ở lò hoặc đã gửi.'; end if;
    delete from product_confirm_drafts where id = (v_x #>> '{}')::uuid and dryer_session_id = v_s.id;
  end loop;

  insert into dryer_kiens (id, session_id, factory_id, thu_tu, lo_key, lo, kien, banh, ca, shift_idx, scan_shift_idx,
                           manual, part, cont, re_ca, gate_at, sent_at, sent_exit, first_box, last_box)
  select (k ->> 'id')::uuid, v_s.id, v_s.factory_id, (k ->> 'thuTu')::int, k ->> 'key', k ->> 'lo', k ->> 'kien', (k ->> 'banh')::int, k ->> 'ca',
         (k ->> 'shiftIdx')::int, (k ->> 'scanShiftIdx')::int,
         coalesce((k ->> 'manual')::boolean, false), coalesce((k ->> 'part')::boolean, false),
         coalesce((k ->> 'cont')::boolean, false), coalesce((k ->> 'reCa')::boolean, false),
         dryer_ts((k ->> 'gateAt')::numeric), dryer_ts((k ->> 'sentAt')::numeric), dryer_ts((k ->> 'sentExit')::numeric),
         (k ->> 'firstBox')::int, (k ->> 'lastBox')::int
  from jsonb_array_elements(p -> 'kiens') k
  on conflict (id) do update set
    thu_tu = excluded.thu_tu, manual = excluded.manual, banh = excluded.banh, ca = excluded.ca, shift_idx = excluded.shift_idx,
    part = excluded.part, cont = excluded.cont, re_ca = excluded.re_ca, gate_at = excluded.gate_at,
    sent_at = excluded.sent_at, sent_exit = excluded.sent_exit, first_box = excluded.first_box, last_box = excluded.last_box
  where dryer_kiens.session_id = v_s.id;

  -- Gửi kiện: gọi lại submit_confirm_draft_batch từng kiện, đứng tên NGƯỜI QUÉT (2 người 2 điện thoại vẫn gửi được)
  for v_x in select value from jsonb_array_elements(p -> 'sends') loop
    if dryer_ts((v_x ->> 'exitAt')::numeric) > now() + interval '1 minute' then
      raise exception 'Kiện chưa ra lò, không gửi được.';
    end if;
    select * into v_draft from product_confirm_drafts
      where id = (v_x ->> 'id')::uuid and dryer_session_id = v_s.id for update;
    if not found then raise exception 'Nháp của kiện cần gửi không còn.'; end if;
    v_n := (v_x ->> 'banh')::int;
    if v_n > v_draft.so_banh then raise exception 'Kiện % lô % gửi nhiều hơn số bành đã quét.', v_draft.kien, v_draft.ma_lo; end if;

    -- Kiện vắt 2 ca: chỉ gửi phần ca này, phần còn lại ca sau quét lại tem (nháp mới)
    -- submit chép created_at của nháp sang quet_luc ⇒ đặt = giờ ra lò
    update product_confirm_drafts set so_banh = v_n, so_kg = public.product_banh_weight_kg(v_n, loai_banh), ca = v_x ->> 'ca',
        ngay_sx = (v_x ->> 'ngaySx')::date, created_at = dryer_ts((v_x ->> 'exitAt')::numeric)
      where id = v_draft.id;
    select coalesce(array_agg(t.id), '{}') into v_ids from lot_transactions t join lots l on l.id = t.lot_id
      where l.factory_id = v_s.factory_id and lower(trim(l.ma_lo)) = lower(trim(v_draft.ma_lo));
    select r.lot_id into v_lot from submit_confirm_draft_batch(array[v_draft.id], v_draft.created_by,
      jsonb_build_array(jsonb_build_object('draft_id', v_draft.id, 'max_per_kien', (v_x ->> 'maxPerKien')::int))) r;
    select t.id into v_tx_id from lot_transactions t where t.lot_id = v_lot and t.id <> all (v_ids);
    if v_tx_id is null then raise exception 'Không ghi được giao dịch của kiện % lô %.', v_draft.kien, v_draft.ma_lo; end if;
    update dryer_kiens set transaction_id = v_tx_id where id = v_draft.id;
    v_sent := v_sent || jsonb_build_object('id', v_draft.id, 'lotId', v_lot, 'transactionId', v_tx_id,
      'maLo', v_draft.ma_lo, 'loaiCsr', v_draft.loai_csr, 'isNewLot', v_draft.is_new_lot);
  end loop;

  -- Kiện ĐÃ gửi chuyển sang ca sau: cả kiện (restId null) hoặc tách giao dịch
  for v_x in select value from jsonb_array_elements(p -> 'moves') loop
    select t.* into v_tx from lot_transactions t join dryer_kiens k on k.transaction_id = t.id
      where k.id = (v_x ->> 'id')::uuid and k.session_id = v_s.id for update of t;
    if not found then raise exception 'Giao dịch của kiện cần đổi ca không còn.'; end if;
    if v_role is distinct from 'admin' and (
         product_shift_is_locked(v_s.factory_id, v_tx.ngay_nhap, v_tx.ca)
         or product_shift_is_locked(v_s.factory_id, (v_x ->> 'ngaySx')::date, v_x ->> 'ca')) then
      raise exception 'Ca % đã được phê duyệt — chỉ quản trị viên đổi được.', v_tx.ca;
    end if;
    if v_x ->> 'restId' is null then
      update lot_transactions set ca = v_x ->> 'ca', ngay_nhap = (v_x ->> 'ngaySx')::date where id = v_tx.id;
    else
      v_keep := (v_x ->> 'keepBanh')::int;
      if v_keep <= 0 or v_keep >= v_tx.so_banh then raise exception 'Số bành tách ca không hợp lệ.'; end if;
      select k.kien into v_kien from dryer_kiens k where k.id = (v_x ->> 'id')::uuid;
      v_kien := 'kien_' || lower(v_kien);
      if (to_jsonb(v_tx) ->> v_kien)::numeric <> v_tx.so_banh then
        raise exception 'Giao dịch gồm nhiều kiện, không tách ca được.';
      end if;
      v_kg := round(v_tx.so_kg * v_keep / v_tx.so_banh, 2);
      v_tx_id := gen_random_uuid();
      insert into lot_transactions
        select (jsonb_populate_record(v_tx, jsonb_build_object('id', v_tx_id, v_kien, v_tx.so_banh - v_keep,
          'so_banh', v_tx.so_banh - v_keep, 'so_kg', v_tx.so_kg - v_kg, 'ca', v_x ->> 'ca', 'ngay_nhap', v_x ->> 'ngaySx', 'nap', '{}'::jsonb))).*;
      execute format('update lot_transactions set %I = $1, so_banh = $1, so_kg = $2 where id = $3', v_kien)
        using v_keep, v_kg, v_tx.id;
      update dryer_kiens set transaction_id = v_tx_id where id = (v_x ->> 'restId')::uuid and session_id = v_s.id;
    end if;
    v_lots := v_lots || v_tx.lot_id;
  end loop;

  -- Tính lại giờ ra lò kiện đã gửi (ngưng lùi / đổi thùng / tách ca)
  for v_x in select value from jsonb_array_elements(p -> 'retimes') loop
    select t.* into v_tx from lot_transactions t join dryer_kiens k on k.transaction_id = t.id
      where k.id = (v_x ->> 'id')::uuid and k.session_id = v_s.id for update of t;
    continue when not found;   -- giao dịch đã bị quản trị viên xoá
    if v_role is distinct from 'admin' and product_shift_is_locked(v_s.factory_id, v_tx.ngay_nhap, v_tx.ca) then
      raise exception 'Ca % đã được phê duyệt — chỉ quản trị viên đổi giờ ra lò.', v_tx.ca;
    end if;
    update lot_transactions set quet_luc = dryer_ts((v_x ->> 'exitAt')::numeric) where id = v_tx.id;
  end loop;
  -- Phần kiện ca sau của giao dịch vừa tách giữ giờ thùng cuối của chính nó
  update lot_transactions t set quet_luc = k.sent_exit
    from dryer_kiens k, jsonb_array_elements(p -> 'moves') m
    where k.id = (m ->> 'restId')::uuid and t.id = k.transaction_id;

  for v_lot in select distinct unnest(v_lots) loop
    perform sync_lot_master_snapshot(v_lot);
  end loop;

  insert into dryer_box_qc (session_id, box, factory_id, cut_ok, cut_n, reweigh_kg, reweigh_manual, fe_ok, nonfe_ok, sus_ok, metal_n, updated_by)
  select v_s.id, (q ->> 'box')::int, v_s.factory_id, (q ->> 'cut')::boolean, (q ->> 'cutN')::int, (q ->> 'kg')::numeric,
         coalesce((q ->> 'kgManual')::boolean, false),
         (q ->> 'fe')::boolean, (q ->> 'nonfe')::boolean, (q ->> 'sus')::boolean, (q ->> 'metN')::int, p_actor
  from jsonb_array_elements(p -> 'qc') q
  on conflict (session_id, box) do update set
    cut_ok = excluded.cut_ok, cut_n = excluded.cut_n, reweigh_kg = excluded.reweigh_kg, reweigh_manual = excluded.reweigh_manual, fe_ok = excluded.fe_ok,
    nonfe_ok = excluded.nonfe_ok, sus_ok = excluded.sus_ok, metal_n = excluded.metal_n,
    updated_by = excluded.updated_by, updated_at = now();

  insert into dryer_gates (session_id, factory_id, kien_id, shift_idx, lo_key, data, checked_by, checked_at)
  select v_s.id, v_s.factory_id, (g ->> 'id')::uuid, (g ->> 'shiftIdx')::int, g ->> 'key', g - 'id', p_actor, dryer_ts((g ->> 'at')::numeric)
  from jsonb_array_elements(p -> 'gates') g;

  if jsonb_typeof(p -> 'shift') = 'object' then
    v_x := p -> 'shift';
    insert into dryer_shifts (session_id, factory_id, day_chuyen, shift_idx, ca, ngay_sx, base, to_box, f05, f13, closed_by)
      values (v_s.id, v_s.factory_id, v_s.day_chuyen, (v_x ->> 'shiftIdx')::int, v_x ->> 'ca', (v_x ->> 'ngaySx')::date,
              (v_x ->> 'base')::int, (v_x ->> 'to')::int, v_x -> 'f05', v_x -> 'f13', p_actor);
  end if;

  update dryer_sessions set
    state = p -> 'state', ngay_sx = (p ->> 'ngaySx')::date, version = version + 1, updated_at = now(),
    trang_thai = case when (p ->> 'close')::boolean then 'da_dong' else trang_thai end,
    closed_by = case when (p ->> 'close')::boolean then p_actor end,
    closed_at = case when (p ->> 'close')::boolean then now() end
    where id = v_s.id;
  insert into dryer_events (session_id, factory_id, client_id, kind, detail, version, actor_id, client_at)
    values (v_s.id, v_s.factory_id, (p ->> 'clientId')::uuid, p ->> 'kind', coalesce(p -> 'detail', '{}'::jsonb),
            v_s.version + 1, p_actor, dryer_ts((p ->> 'clientAt')::numeric));

  perform set_config('dryer.in_commit', '', true);
  return jsonb_build_object('replay', false, 'version', v_s.version + 1, 'sent', v_sent);
end $$;

revoke all on function public.dryer_commit(uuid, integer, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.dryer_commit(uuid, integer, uuid, jsonb) to service_role;

-- ── 5. dryer_edit_kien (bản gốc: 20261286_dryer_kien_edit_rights.sql) ────────
create or replace function public.dryer_edit_kien(
  p_session_id uuid, p_version integer, p_actor uuid, p jsonb, p_kien_id uuid, p_info jsonb
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_s        dryer_sessions;
  v_role     text;
  v_d        product_confirm_drafts;
  v_lot      lots;
  v_has_tx   boolean := false;
  v_boc      text := nullif(btrim(coalesce(p_info ->> 'boc', '')), '');
  v_tham     text := nullif(btrim(coalesce(p_info ->> 'tham', '')), '');
  v_pallet   text[];
  v_banh     integer := (p_info ->> 'banh')::int;
  v_boc_chg  boolean;
  v_tham_chg boolean;
  v_ca_khoa  text;
  v_boss     boolean;       -- quản trị viên hoặc Giám đốc / Phó giám đốc nhà máy
begin
  select * into v_s from dryer_sessions where id = p_session_id for update;
  if not found then raise exception 'Không tìm thấy phiên lò sấy.'; end if;
  -- Mất mạng gửi lại: đã ghi rồi thì không ghi đè lên sửa đổi mới hơn
  if exists (select 1 from dryer_events where session_id = v_s.id and client_id = (p ->> 'clientId')::uuid) then
    return jsonb_build_object('replay', true, 'version', v_s.version, 'sent', '[]'::jsonb);
  end if;
  select role into v_role from profiles where id = p_actor and factory_id = v_s.factory_id and status = 'active';
  if not found then raise exception 'Tài khoản không thuộc nhà máy này hoặc đã khoá.'; end if;
  select * into v_d from product_confirm_drafts where id = p_kien_id and dryer_session_id = v_s.id;
  if not found then raise exception 'Kiện vừa ra lò và đã gửi, hoặc đã bị xoá — mở lại để sửa.'; end if;
  perform pg_advisory_xact_lock(hashtext(v_s.factory_id::text || ':' || v_d.ma_lo));
  select * into v_d from product_confirm_drafts where id = p_kien_id for update;
  v_boss := v_role is not distinct from 'admin' or product_is_plant_director(v_s.factory_id, p_actor);
  if not v_boss and v_d.created_by is distinct from p_actor then
    raise exception 'Chỉ người quét kiện, Giám đốc / Phó giám đốc nhà máy hoặc quản trị viên sửa được kiện này.';
  end if;

  select array_agg(x) into v_pallet from jsonb_array_elements_text(coalesce(p_info -> 'pallet', '[]'::jsonb)) x;
  if v_boc is null then raise exception 'Chưa chọn bọc.'; end if;
  if v_pallet is null then raise exception 'Chưa chọn loại pallet.'; end if;
  if coalesce(v_banh, 0) < 1 then raise exception 'Số bành phải lớn hơn 0.'; end if;
  v_boc_chg  := v_boc is distinct from v_d.boc;
  v_tham_chg := v_tham is not null and v_tham is distinct from v_d.tham;

  select l.* into v_lot from lots l
    where l.factory_id = v_s.factory_id and lower(trim(l.ma_lo)) = lower(trim(v_d.ma_lo)) and l.loai_csr = v_d.loai_csr
    order by l.created_at desc limit 1 for update;
  if found then
    select exists (select 1 from lot_transactions t where t.lot_id = v_lot.id) into v_has_tx;
  end if;

  if v_has_tx and (v_boc_chg or v_tham_chg) then
    if not v_boss then
      select t.ca || ' ngày ' || to_char(t.ngay_nhap, 'DD/MM') into v_ca_khoa from lot_transactions t
        where t.lot_id = v_lot.id and dryer_shift_is_closed(v_s.factory_id, t.ngay_nhap, t.ca) limit 1;
      if v_ca_khoa is not null then
        raise exception 'Lô % có kiện thuộc ca % đã kết thúc — Giám đốc / Phó giám đốc nhà máy hoặc quản trị viên mới đổi được bọc / thảm.', v_lot.ma_lo, v_ca_khoa;
      end if;
    end if;
    if v_lot.trang_thai = 'Xuất hàng' then raise exception 'Lô % đã xuất hàng, không đổi được bọc / thảm.', v_lot.ma_lo; end if;
    if v_boc_chg and exists (select 1 from lot_transactions t where t.lot_id = v_lot.id and coalesce(t.boc, v_lot.boc) is distinct from v_lot.boc) then
      raise exception 'Lô % đang có kiện khác bọc (đã Thay bọc) — sửa ở trang Thành phẩm.', v_lot.ma_lo;
    end if;
    if v_role is distinct from 'admin' then
      select t.ca || ' ngày ' || to_char(t.ngay_nhap, 'DD/MM') into v_ca_khoa from lot_transactions t
        where t.lot_id = v_lot.id and product_shift_is_locked(v_s.factory_id, t.ngay_nhap, t.ca) limit 1;
      if v_ca_khoa is not null then
        raise exception 'Lô % có kiện thuộc ca % đã phê duyệt — quản trị viên mới đổi được bọc / thảm.', v_lot.ma_lo, v_ca_khoa;
      end if;
    end if;
    if v_boc_chg then update lot_transactions t set boc = v_boc where t.lot_id = v_lot.id; end if;
    update lots l set boc = v_boc, tham = coalesce(v_tham, l.tham) where l.id = v_lot.id;
    perform sync_lot_master_snapshot(v_lot.id);
    insert into lot_admin_edits (factory_id, lot_id, loai, actor_id, ly_do, truoc, sau)
      values (v_s.factory_id, v_lot.id, 'sua_giao_dich', p_actor, 'Sửa kiện ' || v_d.kien || ' ở màn Lò sấy',
              jsonb_build_object('boc', v_lot.boc, 'tham', v_lot.tham),
              jsonb_build_object('boc', v_boc, 'tham', coalesce(v_tham, v_lot.tham), 'boc_lan_ca_lo', v_boc_chg));
  end if;
  if v_has_tx and exists (
      select 1 from lot_transactions t where t.lot_id = v_lot.id and (to_jsonb(t) ->> ('kien_' || lower(v_d.kien)))::numeric > 0
        and coalesce(array_length(t.pallet, 1), 0) > 0 and t.pallet is distinct from v_pallet) then
    raise exception 'Kiện % lô % đã có phần gửi với pallet khác — sửa pallet ở phần đã gửi trước.', v_d.kien, v_d.ma_lo;
  end if;

  if v_boc_chg then
    update lot_prediction_lots l set boc = v_boc
      where l.factory_id = v_s.factory_id and l.ma_lo = v_d.ma_lo and l.loai_csr = v_d.loai_csr and l.trang_thai <> 'Hủy';
  end if;
  if v_boc_chg or v_tham_chg then
    update product_confirm_drafts d set boc = v_boc, tham = coalesce(v_tham, d.tham)
      where d.factory_id = v_s.factory_id and d.ma_lo = v_d.ma_lo and d.loai_csr = v_d.loai_csr;
  end if;
  update product_confirm_drafts d set pallet = v_pallet, nap = nullif(btrim(coalesce(p_info ->> 'nap', '')), '')
    where d.factory_id = v_s.factory_id and d.ma_lo = v_d.ma_lo and d.loai_csr = v_d.loai_csr and d.kien = v_d.kien;

  perform set_config('dryer.in_commit', '1', true);
  update product_confirm_drafts d set so_banh = v_banh, so_kg = public.product_banh_weight_kg(v_banh, d.loai_banh),
      chi_thi = nullif(btrim(coalesce(p_info ->> 'chiThi', '')), ''), ghi_chu_quet = nullif(btrim(coalesce(p_info ->> 'ghiChuQuet', '')), '')
    where d.id = v_d.id;

  -- Kiểm version, ghi cách xếp thùng + nhật ký; lỗi thì huỷ cả phần trên
  return dryer_commit(p_session_id, p_version, p_actor, p);
end $$;
revoke all on function public.dryer_edit_kien(uuid, integer, uuid, jsonb, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.dryer_edit_kien(uuid, integer, uuid, jsonb, uuid, jsonb) to service_role;

-- ── Kiểm chứng sau khi chạy ──────────────────────────────────────────────────
-- SELECT
--   public.product_banh_weight_kg(1, 33.33)   AS b1,    -- 33.33
--   public.product_banh_weight_kg(2, 33.33)   AS b2,    -- 66.67
--   public.product_banh_weight_kg(3, 33.33)   AS b3,    -- 100.00
--   public.product_banh_weight_kg(30, 33.33)  AS b30,   -- 1000.00
--   public.product_banh_weight_kg(36, 33.33)  AS b36,   -- 1200.00
--   public.product_banh_weight_kg(144, 33.33) AS b144,  -- 4800.00
--   public.product_banh_weight_kg(144, 35)    AS b35,   -- 5040.00
--   public.product_banh_weight_kg(240, 20)    AS b20;   -- 4800.00
