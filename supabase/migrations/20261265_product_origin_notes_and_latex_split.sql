-- Migration: 20261265_product_origin_notes_and_latex_split.sql
--
-- 1) Tách riêng cột `ghi_chu_quet` (ghi chú văn bản tự do khi quét thành phẩm, vd "pallet chưa nghiệm thu")
--    khỏi cột `ghi_chu` (Mã nguồn gốc — danh mục required_notes, vd TM, GCTPK, rỗng = NT) trên
--    `product_confirm_drafts`, `lot_transactions`, `lots`, kèm cờ `is_tank_split` trên `product_confirm_drafts`.
-- 2) Cập nhật `latex_tank_kien_progress`: khớp `loai_csr`, tính đúng `kien_allocations` và chỉ đếm bành thật
--    gắn đúng `lt.ngan_id = p_ngan_id` (tránh chốt nhầm Hồ 1/1 khi kiện được chuyển sang Hồ 2/1).
-- 3) Cập nhật `submit_confirm_draft_batch` (chép từ 20261264):
--    - Ghi `ghi_chu_quet` vào `lot_transactions` và tổng hợp lên `lots.ghi_chu_quet`.
--    - Hồ Mủ nước (`la_ho = true`): chặn cứng trần **100% quy khô hồ** (thay vì 110%) và tôn trọng hạn mức
--      phân bổ bành của từng hồ trong `kien_allocations` (vd `02cs/26 B = 20 bành`).
--    - Không ghi đè `ngan_id` về Hồ 1 đối với nháp tách hồ (`is_tank_split = true`) hoặc đã có trong `kien_allocations`.
--    - Ngăn Mủ tạp (`la_ho = false`): giữ nguyên trần 110% và toàn bộ nghiệp vụ hiện hành.
--
-- Chạy tay trên Supabase SQL Editor SAU 20261264, TRƯỚC deploy. Idempotent.

-- ── 1. Bổ sung cột ghi_chu_quet & is_tank_split ──────────────────────────────────────────────
ALTER TABLE public.product_confirm_drafts
  ADD COLUMN IF NOT EXISTS ghi_chu_quet TEXT NULL,
  ADD COLUMN IF NOT EXISTS is_tank_split BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE public.lot_transactions
  ADD COLUMN IF NOT EXISTS ghi_chu_quet TEXT NULL;

ALTER TABLE public.lots
  ADD COLUMN IF NOT EXISTS ghi_chu_quet TEXT NULL;

COMMENT ON COLUMN public.product_confirm_drafts.ghi_chu_quet IS
  'Ghi chú văn bản tự do khi quét thành phẩm (khác ghi_chu = Mã nguồn gốc).';
COMMENT ON COLUMN public.product_confirm_drafts.is_tank_split IS
  'true khi nháp là phần tách sang hồ thứ 2 của 1 kiện Mủ nước ngay tại màn quét.';
COMMENT ON COLUMN public.lot_transactions.ghi_chu_quet IS
  'Ghi chú văn bản tự do của giao dịch quét thành phẩm.';
COMMENT ON COLUMN public.lots.ghi_chu_quet IS
  'Tổng hợp ghi chú văn bản tự do từ các lần quét thành phẩm của lô (khác lots.ghi_chu = Mã nguồn gốc).';

-- ── 2. Cập nhật latex_tank_kien_progress (khớp loai_csr + kien_allocations + đúng ngan_id) ──
CREATE OR REPLACE FUNCTION public.latex_tank_kien_progress(
  p_ngan_id UUID,
  OUT du_kien INTEGER,
  OUT da_quet INTEGER
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH k_full AS (
    SELECT p.factory_id, p.loai_csr, p.ma_lo, x.kien
    FROM lot_prediction_lots p
    CROSS JOIN LATERAL (VALUES
      ('a', p.kien_a_ngan_id),
      ('b', p.kien_b_ngan_id),
      ('c', p.kien_c_ngan_id),
      ('d', p.kien_d_ngan_id)
    ) AS x(kien, ngan_id)
    WHERE p.trang_thai <> 'Hủy'
      AND x.ngan_id = p_ngan_id
      AND NOT (
        jsonb_typeof(p.kien_allocations -> x.kien) = 'array'
        AND jsonb_array_length(p.kien_allocations -> x.kien) > 0
      )
  ),
  k_partial AS (
    SELECT p.factory_id, p.loai_csr, p.ma_lo, k.kien
    FROM lot_prediction_lots p
    CROSS JOIN (VALUES ('a'), ('b'), ('c'), ('d')) AS k(kien)
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE
        WHEN jsonb_typeof(p.kien_allocations -> k.kien) = 'array' THEN p.kien_allocations -> k.kien
        ELSE '[]'::jsonb
      END
    ) e
    WHERE p.trang_thai <> 'Hủy'
      AND NULLIF(e ->> 'ngan_id', '')::UUID = p_ngan_id
      AND COALESCE((e ->> 'banh')::INTEGER, 0) > 0
  ),
  k AS (
    SELECT DISTINCT factory_id, loai_csr, ma_lo, kien FROM (
      SELECT * FROM k_full
      UNION ALL
      SELECT * FROM k_partial
    ) u
  ),
  real AS (
    SELECT k.ma_lo, k.loai_csr, k.kien,
      COALESCE((
        SELECT SUM(CASE k.kien
          WHEN 'a' THEN lt.kien_a
          WHEN 'b' THEN lt.kien_b
          WHEN 'c' THEN lt.kien_c
          ELSE lt.kien_d END)
        FROM lots l
        JOIN lot_transactions lt ON lt.lot_id = l.id
        WHERE l.factory_id = k.factory_id
          AND lower(trim(l.ma_lo)) = lower(trim(k.ma_lo))
          AND lower(trim(COALESCE(l.loai_csr, ''))) = lower(trim(k.loai_csr))
          AND lt.ngan_id = p_ngan_id
      ), 0) AS banh
    FROM k
  )
  SELECT COUNT(*)::int, COUNT(*) FILTER (WHERE banh > 0)::int FROM real
$$;

-- ── 3. Cập nhật submit_confirm_draft_batch (100% QK hồ Mủ nước + tách hồ + ghi_chu_quet) ────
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
  v_plan_ngan             UUID;
  v_plan_allocs           JSONB;
  v_in_allocs             BOOLEAN;
  v_alloc_banh_for_ngan   INTEGER;
  v_from_ngan             UUID;
  v_draft_ngan            UUID;
  v_note_text             TEXT;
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
        -- Tính lại phân bổ nếu ngăn mới nằm trong kien_allocations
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

    -- Hồ Mủ nước có phân bổ bành lẻ trên kiện: chặn vượt số bành dự kiến cho đúng hồ đó.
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

    -- Hồ Mủ nước: chặn cứng 100% quy khô hồ; Ngăn Mủ tạp: giữ trần 110%.
    IF v_ngan_la_ho THEN
      v_cap_kg := COALESCE(v_ngan_tong_kho, 0);
      IF v_existing_real_kg + v_so_kg > v_cap_kg + 0.01 THEN
        RAISE EXCEPTION 'Hồ % sẽ vượt quá 100%% quy khô hồ (% / % kg) sau khi gửi lô % kiện % — vui lòng kiểm tra lại hoặc tách hồ.',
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
