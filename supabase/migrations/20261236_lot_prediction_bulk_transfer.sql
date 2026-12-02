-- Migration: 20261236_lot_prediction_bulk_transfer.sql
--
-- Đợt 2 GĐ2 (cung_cap_dl/sua_bug_2.md Phần 1) — Dự đoán thành phẩm:
--   1. lot_prediction_ngans_used_kg(): sức chứa đã dùng của ngăn (thật + dự kiến + giữ chỗ kiện dở dang)
--      tính BẰNG SQL — y hệt computeNganCapacities() ở predict/prediction-server.ts — để kiểm 110% NGAY TRONG
--      KHOÁ (trước đây kiểm ở JS rồi mới gọi RPC ⇒ 2 thao tác đồng thời cùng lọt > 110%).
--   2. transfer_predicted_kiens_ngan(): chuyển 1 dải kiện DỰ KIẾN từ ngăn nguồn sang ngăn đích (1 giao
--      dịch). Mỗi nhóm (CSR, bành, hậu tố, năm, bọc, thảm) sinh 1 "đợt chuyển ngăn" ở ngăn đích
--      (lot_prediction_batches.transfer_group_id) ⇒ in lại tem đúng các kiện đã chuyển.
--   3. update_predicted_lot_kiens(): sửa ngăn từng kiện ở màn Dự đoán (thay updatePredictionLot cũ —
--      không ghi nhật ký, cho đổi kiện đang có nháp / đã sản xuất, kiểm sức chứa ngoài khoá).
--   4. swap_predicted_kien_ngan(): chép 20260928 + kiểm 110% trong khoá.
--   5. submit_confirm_draft_batch(): chép 20261213 (giữ vòng v_touched_ngans) +
--        - kiện chưa có bành thật mà nháp ≠ ngăn kế hoạch ⇒ đổi nháp sang ngăn kế hoạch TRƯỚC khi kiểm
--          (kiện quét lúc mất mạng theo gói cũ, ngăn vừa bị chuyển);
--        - ngăn phải Chờ / Đang sản xuất (admin bỏ qua);
--        - trả thêm cột ngan_doi_tu; chỉ service_role gọi được (trước đây authenticated gọi thẳng được
--          với p_user_id tuỳ ý).
--
-- Chạy tay trên Supabase SQL Editor TRƯỚC khi deploy code. Idempotent.
-- Mọi CREATE OR REPLACE submit_confirm_draft_batch về sau PHẢI chép từ file này.

-- ── 0. Cột mới ───────────────────────────────────────────────────────────────────────────────
ALTER TABLE lot_prediction_ngan_changes ADD COLUMN IF NOT EXISTS transfer_group_id UUID;
ALTER TABLE lot_prediction_ngan_changes ADD COLUMN IF NOT EXISTS reason TEXT;
-- doi_ngan (quét QR) | chuyen_ngan (chuyển dải ở màn Dự đoán) | sua_lo (sửa lô ở màn Dự đoán)
ALTER TABLE lot_prediction_ngan_changes ADD COLUMN IF NOT EXISTS nguon TEXT NOT NULL DEFAULT 'doi_ngan';
CREATE INDEX IF NOT EXISTS idx_lot_prediction_ngan_changes_lo
  ON lot_prediction_ngan_changes (factory_id, ma_lo, kien, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lot_prediction_ngan_changes_group
  ON lot_prediction_ngan_changes (transfer_group_id) WHERE transfer_group_id IS NOT NULL;

ALTER TABLE lot_prediction_batches ADD COLUMN IF NOT EXISTS transfer_group_id UUID;
ALTER TABLE lot_prediction_batches ADD COLUMN IF NOT EXISTS transfer_from_ngan_id UUID REFERENCES ngans(id);
ALTER TABLE lot_prediction_batches ADD COLUMN IF NOT EXISTS transfer_reason TEXT;

-- ── 1. Sức chứa đã dùng của ngăn ─────────────────────────────────────────────────────────────
-- real      = Σ lot_transactions.so_kg của ngăn (lô cùng nhà máy).
-- predicted = Σ kien_weight_kg của kiện dự kiến (trang_thai 'Dự kiến', chưa thành lô thật) trỏ ngăn.
-- reserved  = lô thật Dở dang: kiện đã có 1 phần bành ⇒ phần còn thiếu × loai_banh giữ ở ngăn của giao
--             dịch gần nhất của kiện; kiện chưa có bành ⇒ trọn kien_weight_kg ở ngăn kế hoạch.
-- PHẢI khớp computeNganCapacities() (predict/prediction-server.ts) — scripts/check-prediction-capacity.mjs.
CREATE OR REPLACE FUNCTION lot_prediction_ngans_used_kg(p_factory_id UUID, p_ngan_ids UUID[])
RETURNS TABLE (ngan_id UUID, real_kg NUMERIC, predicted_kg NUMERIC, reserved_kg NUMERIC)
LANGUAGE sql
STABLE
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
  pk AS (
    SELECT x.nid, SUM(COALESCE(p.kien_weight_kg, 0)) AS kg
    FROM lot_prediction_lots p
    CROSS JOIN LATERAL (VALUES (p.kien_a_ngan_id), (p.kien_b_ngan_id), (p.kien_c_ngan_id), (p.kien_d_ngan_id)) AS x(nid)
    WHERE p.factory_id = p_factory_id
      AND p.trang_thai = 'Dự kiến'
      AND p.real_lot_id IS NULL
      AND x.nid IN (SELECT nid FROM ids)
    GROUP BY x.nid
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
         COALESCE((SELECT kg FROM pk p WHERE p.nid = ids.nid), 0),
         COALESCE((SELECT kg FROM res_partial a WHERE a.nid = ids.nid), 0)
           + COALESCE((SELECT kg FROM res_planned b WHERE b.nid = ids.nid), 0)
  FROM ids;
$$;

REVOKE ALL ON FUNCTION lot_prediction_ngans_used_kg(UUID, UUID[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION lot_prediction_ngans_used_kg(UUID, UUID[]) TO service_role;

-- Dây chuyền của ngăn suy từ loai_nl (khớp normalizeDayChuyenFromLoaiNl ở màn Dự đoán).
CREATE OR REPLACE FUNCTION lot_prediction_ngan_day_chuyen(p_loai_nl TEXT)
RETURNS TEXT
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE WHEN lower(COALESCE(p_loai_nl, '')) LIKE '%nước%' OR lower(COALESCE(p_loai_nl, '')) LIKE '%nuoc%'
    THEN 'Mủ nước' ELSE 'Mủ tạp' END;
$$;

-- Kiểm 110% sau khi đã ghi (cùng giao dịch, ngăn đã khoá FOR UPDATE).
CREATE OR REPLACE FUNCTION lot_prediction_assert_ngan_capacity(p_factory_id UUID, p_ngan_id UUID)
RETURNS NUMERIC
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_tong_kho NUMERIC;
  v_ma TEXT;
  v_used NUMERIC;
BEGIN
  SELECT COALESCE(tong_kho, 0), ma_ngan INTO v_tong_kho, v_ma FROM ngans WHERE id = p_ngan_id AND factory_id = p_factory_id;
  SELECT u.real_kg + u.predicted_kg + u.reserved_kg INTO v_used
    FROM lot_prediction_ngans_used_kg(p_factory_id, ARRAY[p_ngan_id]) u;
  v_used := COALESCE(v_used, 0);
  IF v_used > v_tong_kho * 1.1 + 0.5 THEN
    RAISE EXCEPTION 'Ngăn % sẽ vượt 110%% (dự kiến % %%) — giảm số kiện chuyển sang ngăn này.',
      COALESCE(v_ma, '?'), CASE WHEN v_tong_kho > 0 THEN round(v_used / v_tong_kho * 100, 1) ELSE 0 END;
  END IF;
  RETURN v_used;
END;
$$;

REVOKE ALL ON FUNCTION lot_prediction_assert_ngan_capacity(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION lot_prediction_assert_ngan_capacity(UUID, UUID) TO service_role;

-- ── 2. Chuyển dải kiện dự kiến sang ngăn khác ────────────────────────────────────────────────
-- p_items = [{"ma_lo":"2120cs/26","kien":"D"}, ...]. Mọi kiện phải: thuộc lô dự đoán còn hiệu lực, kế hoạch
-- đang = ngăn nguồn, chưa có bành thật, không nằm trong unassignable_kien. Có nháp chưa gửi ⇒ chặn, trừ khi
-- p_move_drafts (nháp phải đang ở ngăn nguồn, chuyển theo). Ngăn đích Chờ/Đang SX, cùng dây chuyền, ≤ 110%.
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
  IF v_tgt.trang_thai NOT IN ('Chờ sản xuất', 'Đang sản xuất') THEN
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

  -- Khoá theo mã lô (cùng khoá với gửi nháp / đổi ngăn) — sắp theo mã để tránh deadlock.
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

    -- 1 "đợt chuyển ngăn" ở ngăn đích cho mỗi nhóm thông số (in lại tem theo đợt).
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

-- ── 3. Sửa ngăn từng kiện ở màn Dự đoán ──────────────────────────────────────────────────────
-- p_assign = {"A": "<ngan uuid>" | null, ...} — CHỈ các kiện thay đổi. Kiện có bành thật / nháp / thuộc
-- unassignable ⇒ chặn. Lô "Đã dùng" chỉ admin. Ghi nhật ký (nguon = sua_lo). Kiểm 110% mọi ngăn nhận thêm.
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
  v_drafts     INTEGER;
  v_ngan       RECORD;
  v_targets    UUID[] := '{}';
  v_t          UUID;
  v_a UUID; v_b UUID; v_c UUID; v_d UUID;
  v_ba UUID; v_bb UUID; v_bc UUID; v_bd UUID;
  v_all_filled BOOLEAN;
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
  SELECT l.id INTO v_lot_id FROM lots l WHERE l.factory_id = p_factory_id AND l.ma_lo = v_pred.ma_lo LIMIT 1;

  FOR v_letter IN SELECT unnest(ARRAY['A', 'B', 'C', 'D']) LOOP
    CONTINUE WHEN NOT (p_assign ? v_letter);
    v_new := NULLIF(p_assign->>v_letter, '')::uuid;
    v_old := CASE v_letter WHEN 'A' THEN v_a WHEN 'B' THEN v_b WHEN 'C' THEN v_c ELSE v_d END;
    CONTINUE WHEN v_new IS NOT DISTINCT FROM v_old;

    IF lower(v_letter) = ANY (SELECT lower(x) FROM unnest(COALESCE(v_pred.unassignable_kien, '{}'::text[])) x) THEN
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
      IF v_ngan.trang_thai NOT IN ('Chờ sản xuất', 'Đang sản xuất') THEN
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

  v_all_filled := (v_a IS NOT NULL OR 'a' = ANY (SELECT lower(x) FROM unnest(COALESCE(v_pred.unassignable_kien, '{}'::text[])) x))
    AND (v_b IS NOT NULL OR 'b' = ANY (SELECT lower(x) FROM unnest(COALESCE(v_pred.unassignable_kien, '{}'::text[])) x))
    AND (v_c IS NOT NULL OR 'c' = ANY (SELECT lower(x) FROM unnest(COALESCE(v_pred.unassignable_kien, '{}'::text[])) x))
    AND (v_d IS NOT NULL OR 'd' = ANY (SELECT lower(x) FROM unnest(COALESCE(v_pred.unassignable_kien, '{}'::text[])) x));

  UPDATE lot_prediction_lots SET
    kien_a_ngan_id = v_a, kien_b_ngan_id = v_b, kien_c_ngan_id = v_c, kien_d_ngan_id = v_d,
    kien_a_batch_id = v_ba, kien_b_batch_id = v_bb, kien_c_batch_id = v_bc, kien_d_batch_id = v_bd,
    carry_over_status = CASE WHEN real_lot_id IS NOT NULL THEN carry_over_status
                             WHEN v_all_filled THEN 'none' ELSE 'pending' END
  WHERE id = v_pred.id;

  FOREACH v_t IN ARRAY v_targets LOOP
    PERFORM lot_prediction_assert_ngan_capacity(p_factory_id, v_t);
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION update_predicted_lot_kiens(UUID, UUID, JSONB, UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION update_predicted_lot_kiens(UUID, UUID, JSONB, UUID, BOOLEAN) TO service_role;

-- ── 4. Đổi ngăn 1 kiện khi quét QR (chép 20260928 + kiểm 110% trong khoá + nhật ký nguon) ────
CREATE OR REPLACE FUNCTION swap_predicted_kien_ngan(
  p_factory_id   UUID,
  p_ma_lo        TEXT,
  p_kien         TEXT,
  p_old_ngan_id  UUID,
  p_new_ngan_id  UUID,
  p_actor_id     UUID,
  p_draft_id     UUID DEFAULT NULL
) RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_pred          RECORD;
  v_current_ngan  UUID;
  v_lot_id        UUID;
  v_real_banh     NUMERIC := 0;
  v_other_drafts  INTEGER := 0;
  v_new_status    TEXT;
BEGIN
  IF p_kien NOT IN ('A', 'B', 'C', 'D') THEN
    RAISE EXCEPTION 'Kiện không hợp lệ.';
  END IF;
  IF p_new_ngan_id IS NULL THEN
    RAISE EXCEPTION 'Chưa chọn ngăn mới.';
  END IF;
  IF p_new_ngan_id = p_old_ngan_id THEN
    RAISE EXCEPTION 'Ngăn mới trùng ngăn hiện tại.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_factory_id::text || ':' || p_ma_lo));

  SELECT * INTO v_pred FROM lot_prediction_lots
    WHERE factory_id = p_factory_id AND ma_lo = p_ma_lo AND trang_thai <> 'Hủy'
    FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lô % không có dự đoán — không thể đổi ngăn theo kế hoạch.', p_ma_lo;
  END IF;

  v_current_ngan := CASE p_kien
    WHEN 'A' THEN v_pred.kien_a_ngan_id WHEN 'B' THEN v_pred.kien_b_ngan_id
    WHEN 'C' THEN v_pred.kien_c_ngan_id WHEN 'D' THEN v_pred.kien_d_ngan_id END;
  IF v_current_ngan IS DISTINCT FROM p_old_ngan_id THEN
    RAISE EXCEPTION 'Ngăn dự kiến của kiện % lô % vừa bị người khác thay đổi — vui lòng quét lại.', p_kien, p_ma_lo;
  END IF;

  IF lower(p_kien) = ANY (SELECT lower(x) FROM unnest(COALESCE(v_pred.unassignable_kien, '{}'::text[])) x) THEN
    RAISE EXCEPTION 'Kiện % lô % đã có sản lượng thật từ trước, không đổi ngăn được.', p_kien, p_ma_lo;
  END IF;

  SELECT id INTO v_lot_id FROM lots WHERE factory_id = p_factory_id AND ma_lo = p_ma_lo LIMIT 1;
  IF v_lot_id IS NOT NULL THEN
    SELECT COALESCE(SUM(CASE p_kien
      WHEN 'A' THEN kien_a WHEN 'B' THEN kien_b WHEN 'C' THEN kien_c WHEN 'D' THEN kien_d END), 0)
      INTO v_real_banh FROM lot_transactions WHERE lot_id = v_lot_id;
    IF v_real_banh > 0 THEN
      RAISE EXCEPTION 'Kiện % lô % đã gửi % bành ở ngăn cũ — một kiện không được lấy từ 2 ngăn.', p_kien, p_ma_lo, v_real_banh;
    END IF;
  END IF;

  SELECT COUNT(*) INTO v_other_drafts FROM product_confirm_drafts
    WHERE factory_id = p_factory_id AND ma_lo = p_ma_lo AND kien = p_kien
      AND (p_draft_id IS NULL OR id <> p_draft_id);
  IF v_other_drafts > 0 THEN
    RAISE EXCEPTION 'Kiện % lô % đã có nháp chưa gửi ở ngăn cũ — gửi hoặc xóa nháp đó trước.', p_kien, p_ma_lo;
  END IF;

  SELECT trang_thai INTO v_new_status FROM ngans
    WHERE id = p_new_ngan_id AND factory_id = p_factory_id FOR UPDATE;
  IF v_new_status IS NULL THEN
    RAISE EXCEPTION 'Không tìm thấy ngăn mới.';
  END IF;
  IF v_new_status NOT IN ('Chờ sản xuất', 'Đang sản xuất') THEN
    RAISE EXCEPTION 'Ngăn mới đang ở trạng thái "%", không nhận thành phẩm.', v_new_status;
  END IF;

  UPDATE lot_prediction_lots SET
    kien_a_ngan_id = CASE WHEN p_kien = 'A' THEN p_new_ngan_id ELSE kien_a_ngan_id END,
    kien_b_ngan_id = CASE WHEN p_kien = 'B' THEN p_new_ngan_id ELSE kien_b_ngan_id END,
    kien_c_ngan_id = CASE WHEN p_kien = 'C' THEN p_new_ngan_id ELSE kien_c_ngan_id END,
    kien_d_ngan_id = CASE WHEN p_kien = 'D' THEN p_new_ngan_id ELSE kien_d_ngan_id END
  WHERE id = v_pred.id;

  IF p_draft_id IS NOT NULL THEN
    UPDATE product_confirm_drafts SET ngan_id = p_new_ngan_id
      WHERE id = p_draft_id AND factory_id = p_factory_id AND ma_lo = p_ma_lo AND kien = p_kien;
  END IF;

  INSERT INTO lot_prediction_ngan_changes
    (factory_id, prediction_lot_id, ma_lo, kien, old_ngan_id, new_ngan_id, draft_id, actor_id, nguon)
  VALUES
    (p_factory_id, v_pred.id, p_ma_lo, p_kien, p_old_ngan_id, p_new_ngan_id, p_draft_id, p_actor_id, 'doi_ngan');

  PERFORM lot_prediction_assert_ngan_capacity(p_factory_id, p_new_ngan_id);
END;
$$;

REVOKE ALL ON FUNCTION swap_predicted_kien_ngan(UUID, TEXT, TEXT, UUID, UUID, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION swap_predicted_kien_ngan(UUID, TEXT, TEXT, UUID, UUID, UUID, UUID) TO service_role;

-- ── 5. Gửi nháp: chép 20261213 + đổi sang ngăn kế hoạch + kiểm trạng thái ngăn ───────────────
DROP FUNCTION IF EXISTS submit_confirm_draft_batch(UUID[], UUID, JSONB);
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
    ORDER BY lk.ma_lo FOR UPDATE;

  FOR v_draft IN
    SELECT * FROM product_confirm_drafts WHERE id = ANY(p_draft_ids) ORDER BY created_at ASC
  LOOP
    IF public.product_shift_is_locked(v_draft.factory_id, v_draft.ngay_sx, v_draft.ca)
       AND v_actor_role IS DISTINCT FROM 'admin' THEN
      RAISE EXCEPTION 'Ca sản xuất % - Ca % của lô % đã được duyệt & khóa, không thể gửi nháp này.',
        v_draft.ngay_sx, v_draft.ca, v_draft.ma_lo;
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext(v_draft.factory_id::text || ':' || v_draft.ma_lo));

    v_draft_ngan := v_draft.ngan_id;
    v_from_ngan := NULL;

    SELECT l.id, l.trang_thai, l.loai_csr, l.loai_banh, l.boc
      INTO v_lot_id, v_lot_status, v_lot_csr, v_lot_banh, v_lot_boc
      FROM lots l WHERE l.factory_id = v_draft.factory_id AND l.ma_lo = v_draft.ma_lo
      ORDER BY l.created_at DESC LIMIT 1;

    -- Bành thật của kiện (lô chưa có ⇒ 0) — cần trước để biết có được đổi sang ngăn kế hoạch không.
    v_existing_banh := 0;
    IF v_lot_id IS NOT NULL THEN
      SELECT COALESCE(SUM(
        CASE v_draft.kien
          WHEN 'A' THEN ltk.kien_a WHEN 'B' THEN ltk.kien_b WHEN 'C' THEN ltk.kien_c WHEN 'D' THEN ltk.kien_d
        END
      ), 0) INTO v_existing_banh
      FROM lot_transactions ltk WHERE ltk.lot_id = v_lot_id;
    END IF;

    -- 20261236: kiện chưa có bành thật mà nháp lệch ngăn kế hoạch (vd quét lúc mất mạng theo gói cũ, ngăn
    -- vừa bị chuyển) ⇒ ghi theo ngăn kế hoạch mới.
    IF v_existing_banh = 0 THEN
      v_plan_ngan := NULL;
      SELECT CASE v_draft.kien
          WHEN 'A' THEN p.kien_a_ngan_id WHEN 'B' THEN p.kien_b_ngan_id
          WHEN 'C' THEN p.kien_c_ngan_id WHEN 'D' THEN p.kien_d_ngan_id END
        INTO v_plan_ngan
        FROM lot_prediction_lots p
        WHERE p.factory_id = v_draft.factory_id AND p.ma_lo = v_draft.ma_lo AND p.trang_thai <> 'Hủy';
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
    -- 110% theo sản lượng THẬT (đã có + nháp này): kế hoạch dự kiến của chính kiện này đang nằm ở ngăn nên
    -- không cộng dự kiến / giữ chỗ ở bước gửi (sẽ tính trùng).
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

  -- Khôi phục (mất từ 20260828): tự chuyển ngăn Chờ sản xuất -> Đang sản xuất khi có sản lượng thật.
  FOR v_ngan_id IN SELECT DISTINCT unnest(v_touched_ngans) LOOP
    PERFORM sync_ngan_production_status(v_ngan_id);
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION submit_confirm_draft_batch(UUID[], UUID, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION submit_confirm_draft_batch(UUID[], UUID, JSONB) TO service_role;
