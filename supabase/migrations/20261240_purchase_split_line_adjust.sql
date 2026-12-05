-- ============================================================
-- 2026-12-04 — Phần 2: Tách dòng / Đổi mã một phần trên Phiếu điều chỉnh ĐNMVT
--   1. purchase_effective_lines & purchase_effective_lines_bulk:
--      - Trả TẤT CẢ các dòng của phiếu điều chỉnh đã duyệt mới nhất có parent_line_id = l.id
--        (hỗ trợ 1 dòng gốc → N dòng hiệu lực khác item_id).
--      - Thêm cột effective_line_id UUID ở cuối bảng trả về.
--      - Tính `received` theo (root_line_id, eff_item_id):
--        SUM(+import, -export điều chỉnh gắn purchase_adjust_line_id) + purchase_service_completions.
--   2. purchase_recompute_request:
--      - Gom SUM(received) theo root_line_id vào purchase_request_lines.sl_da_mua.
--      - v_all_full = true chỉ khi MỌI dòng hiệu lực đều đủ received >= so_luong.
--      - Trigger purchase_on_inventory_doc_status: bắt cả phiếu xuất điều chỉnh khi huỷ/ghi sổ.
--   3. purchase_apply_root_line_adjustment + purchase_apply_item_change:
--      - Đổi mã một phần / tách 1 → N dòng: tính phần dư (excess = net_received - keep_qty)
--        của từng mã cũ và nhu cầu (need = so_luong - net_received) của từng dòng mã mới.
--      - Chỉ kiểm tồn mã cũ >= SL thực tế cần chuyển (không đòi đủ 100% SL đã nhập cũ).
--      - Không gỡ purchase_request_line_id trên phiếu nhập gốc; gắn purchase_request_line_id
--        lên cả dòng Xuất điều chỉnh (don_gia = giá bình quân nhập cũ, purchase_receipts âm)
--        và Nhập điều chỉnh (don_gia = giá duyệt mới, purchase_receipts dương).
--      - Tương thích ngược 100% với phiếu điều chỉnh 1-1 cũ và idempotent.
--   4. purchase_receive, purchase_complete_service, purchase_update_actual_price,
--      purchase_apply_line_price (thêm p_item_id DEFAULT NULL), purchase_allocate_line:
--      - Khớp đúng dòng hiệu lực theo (root_line_id, item_id / effective_line_id).
-- Chỉ service_role. Chạy thủ công trên Supabase SQL Editor TRƯỚC deploy. Idempotent.
-- ============================================================

-- ── 1. Thông số hiệu lực (1 phiếu & hàng loạt) ───────────────────────────────
DROP FUNCTION IF EXISTS purchase_effective_lines(UUID);

CREATE OR REPLACE FUNCTION purchase_effective_lines(p_request_id UUID)
RETURNS TABLE (
  root_line_id UUID, item_id UUID, item_code TEXT, item_name TEXT, unit TEXT,
  so_luong NUMERIC, don_gia NUMERIC, received NUMERIC, adjusted BOOLEAN, pending_adjust BOOLEAN,
  effective_line_id UUID
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    l.id AS root_line_id,
    COALESCE(a.item_id, l.item_id) AS item_id,
    COALESCE(a.item_code, l.item_code) AS item_code,
    COALESCE(a.item_name, l.item_name) AS item_name,
    COALESCE(a.unit, l.unit) AS unit,
    COALESCE(a.so_luong, l.so_luong) AS so_luong,
    COALESCE(a.don_gia, l.don_gia) AS don_gia,
    GREATEST(0, COALESCE((
      SELECT SUM(
        CASE
          WHEN d.document_type = 'import' THEN idl.quantity
          WHEN d.document_type = 'export' AND COALESCE(d.la_dieu_chinh, false) AND d.purchase_adjust_line_id IS NOT NULL THEN -idl.quantity
          ELSE 0
        END
      )
      FROM inventory_document_lines idl
      JOIN inventory_documents d ON d.id = idl.document_id
      WHERE idl.purchase_request_line_id = l.id
        AND d.status = 'posted'
        AND (COALESCE(a.item_id, l.item_id) IS NULL OR idl.item_id = COALESCE(a.item_id, l.item_id))
    ), 0))
    + COALESCE((
      SELECT SUM(sc.so_luong)
      FROM purchase_service_completions sc
      WHERE sc.line_id = l.id
        AND (COALESCE(a.item_id, l.item_id) IS NULL OR sc.item_id IS NULL OR sc.item_id = COALESCE(a.item_id, l.item_id))
    ), 0) AS received,
    a.id IS NOT NULL AS adjusted,
    EXISTS (
      SELECT 1 FROM purchase_request_lines pl
      JOIN purchase_requests pr ON pr.id = pl.request_id
      WHERE pl.parent_line_id = l.id AND pr.loai = 'dieu_chinh'
        AND pr.trang_thai IN ('nhap', 'cho_ky', 'tra_ve')
    ) AS pending_adjust,
    COALESCE(a.id, l.id) AS effective_line_id
  FROM purchase_request_lines l
  LEFT JOIN LATERAL (
    SELECT ar.id AS adj_request_id
    FROM purchase_request_lines al0
    JOIN purchase_requests ar ON ar.id = al0.request_id
    WHERE al0.parent_line_id = l.id
      AND ar.loai = 'dieu_chinh'
      AND ar.trang_thai = 'hoan_tat'
    ORDER BY ar.ngay_duyet DESC NULLS LAST, ar.created_at DESC
    LIMIT 1
  ) la ON true
  LEFT JOIN purchase_request_lines a
    ON a.request_id = la.adj_request_id
   AND a.parent_line_id = l.id
  WHERE l.request_id = p_request_id
  ORDER BY l.sort_order, COALESCE(a.sort_order, 0), COALESCE(a.id, l.id)
$$;

REVOKE EXECUTE ON FUNCTION purchase_effective_lines(UUID) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION purchase_effective_lines(UUID) TO service_role;

DROP FUNCTION IF EXISTS purchase_effective_lines_bulk(UUID[]);

CREATE OR REPLACE FUNCTION purchase_effective_lines_bulk(p_request_ids UUID[])
RETURNS TABLE (
  request_id UUID, root_line_id UUID, item_id UUID, item_code TEXT, item_name TEXT, unit TEXT,
  so_luong NUMERIC, don_gia NUMERIC, received NUMERIC, adjusted BOOLEAN, pending_adjust BOOLEAN,
  effective_line_id UUID
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    l.request_id,
    l.id AS root_line_id,
    COALESCE(a.item_id, l.item_id) AS item_id,
    COALESCE(a.item_code, l.item_code) AS item_code,
    COALESCE(a.item_name, l.item_name) AS item_name,
    COALESCE(a.unit, l.unit) AS unit,
    COALESCE(a.so_luong, l.so_luong) AS so_luong,
    COALESCE(a.don_gia, l.don_gia) AS don_gia,
    GREATEST(0, COALESCE((
      SELECT SUM(
        CASE
          WHEN d.document_type = 'import' THEN idl.quantity
          WHEN d.document_type = 'export' AND COALESCE(d.la_dieu_chinh, false) AND d.purchase_adjust_line_id IS NOT NULL THEN -idl.quantity
          ELSE 0
        END
      )
      FROM inventory_document_lines idl
      JOIN inventory_documents d ON d.id = idl.document_id
      WHERE idl.purchase_request_line_id = l.id
        AND d.status = 'posted'
        AND (COALESCE(a.item_id, l.item_id) IS NULL OR idl.item_id = COALESCE(a.item_id, l.item_id))
    ), 0))
    + COALESCE((
      SELECT SUM(sc.so_luong)
      FROM purchase_service_completions sc
      WHERE sc.line_id = l.id
        AND (COALESCE(a.item_id, l.item_id) IS NULL OR sc.item_id IS NULL OR sc.item_id = COALESCE(a.item_id, l.item_id))
    ), 0) AS received,
    a.id IS NOT NULL AS adjusted,
    EXISTS (
      SELECT 1 FROM purchase_request_lines pl
      JOIN purchase_requests pr ON pr.id = pl.request_id
      WHERE pl.parent_line_id = l.id AND pr.loai = 'dieu_chinh'
        AND pr.trang_thai IN ('nhap', 'cho_ky', 'tra_ve')
    ) AS pending_adjust,
    COALESCE(a.id, l.id) AS effective_line_id
  FROM purchase_request_lines l
  LEFT JOIN LATERAL (
    SELECT ar.id AS adj_request_id
    FROM purchase_request_lines al0
    JOIN purchase_requests ar ON ar.id = al0.request_id
    WHERE al0.parent_line_id = l.id
      AND ar.loai = 'dieu_chinh'
      AND ar.trang_thai = 'hoan_tat'
    ORDER BY ar.ngay_duyet DESC NULLS LAST, ar.created_at DESC
    LIMIT 1
  ) la ON true
  LEFT JOIN purchase_request_lines a
    ON a.request_id = la.adj_request_id
   AND a.parent_line_id = l.id
  WHERE l.request_id = ANY(p_request_ids)
  ORDER BY l.request_id, l.sort_order, COALESCE(a.sort_order, 0), COALESCE(a.id, l.id)
$$;

REVOKE EXECUTE ON FUNCTION purchase_effective_lines_bulk(UUID[]) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION purchase_effective_lines_bulk(UUID[]) TO service_role;

-- ── 2. Tính lại "đã mua" + trạng thái phiếu gốc ─────────────────────────────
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
  r RECORD;
BEGIN
  SELECT trang_thai, factory_id INTO v_status, v_factory FROM purchase_requests
  WHERE id = p_request_id AND loai = 'goc' FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;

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

-- Trigger đồng bộ khi phiếu nhập HOẶC phiếu xuất điều chỉnh thay đổi trạng thái (posted ↔ cancelled).
CREATE OR REPLACE FUNCTION purchase_on_inventory_doc_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r RECORD;
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status AND (
    NEW.document_type = 'import'
    OR (NEW.document_type = 'export' AND COALESCE(NEW.la_dieu_chinh, false) AND NEW.purchase_adjust_line_id IS NOT NULL)
  ) THEN
    FOR r IN
      SELECT DISTINCT prl.request_id
      FROM inventory_document_lines idl
      JOIN purchase_request_lines prl ON prl.id = idl.purchase_request_line_id
      WHERE idl.document_id = NEW.id
    LOOP
      PERFORM purchase_recompute_request(r.request_id);
    END LOOP;
  END IF;
  RETURN NEW;
END;
$$;

-- ── 3. Áp đổi mã / tách dòng cho 1 nhóm (adjustment_id, root_line_id) ──────
CREATE OR REPLACE FUNCTION purchase_apply_root_line_adjustment(
  p_factory_id UUID,
  p_adjustment_id UUID,
  p_root_line_id UUID,
  p_actor_id UUID
)
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_adj_req purchase_requests%ROWTYPE;
  v_root purchase_request_lines%ROWTYPE;
  v_req purchase_requests%ROWTYPE;
  v_old_item inventory_items%ROWTYPE;
  v_new_item inventory_items%ROWTYPE;
  v_target_adj purchase_request_lines%ROWTYPE;
  v_wh inventory_warehouses%ROWTYPE;
  v_actor_name TEXT;
  v_so_label TEXT;
  v_reason TEXT;
  v_date DATE := (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::DATE;
  v_has_service BOOLEAN := false;
  v_has_goods BOOLEAN := false;
  v_target_ids UUID[] := '{}';
  v_target_needs NUMERIC[] := '{}';
  v_total_need NUMERIC := 0;
  v_cur_rec NUMERIC;
  v_need NUMERIC;
  v_keep NUMERIC;
  v_excess NUMERIC;
  v_total_avail NUMERIC;
  v_to_move NUMERIC;
  v_wh_take NUMERIC;
  v_qty NUMERIC;
  v_idx INTEGER;
  v_doc_out UUID;
  v_doc_in UUID;
  v_code TEXT;
  v_seq INTEGER;
  v_count INTEGER := 0;
  v_moved_summary TEXT[] := '{}';
  v_single_target_id UUID;
  al RECORD;
  oi RECORD;
  w RECORD;
BEGIN
  SELECT * INTO v_adj_req FROM purchase_requests WHERE id = p_adjustment_id AND factory_id = p_factory_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy phiếu điều chỉnh.'; END IF;

  SELECT * INTO v_root FROM purchase_request_lines WHERE id = p_root_line_id AND factory_id = p_factory_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy dòng đề nghị gốc.'; END IF;

  SELECT * INTO v_req FROM purchase_requests WHERE id = v_root.request_id AND factory_id = p_factory_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy phiếu đề nghị gốc.'; END IF;

  -- Idempotent: đã tạo phiếu kho điều chỉnh cho bất kỳ dòng nào trong nhóm (p_adjustment_id, p_root_line_id).
  IF EXISTS (
    SELECT 1
    FROM inventory_documents d
    JOIN purchase_request_lines pl ON pl.id = d.purchase_adjust_line_id
    WHERE pl.request_id = p_adjustment_id
      AND pl.parent_line_id = p_root_line_id
  ) THEN
    RETURN 0;
  END IF;

  -- Không có dòng điều chỉnh nào cho root line này.
  IF NOT EXISTS (
    SELECT 1 FROM purchase_request_lines
    WHERE request_id = p_adjustment_id AND parent_line_id = p_root_line_id
  ) THEN
    RETURN 0;
  END IF;

  -- Kiểm tra vật tư ↔ dịch vụ trên toàn bộ mã liên quan (mã mới + mã đã nhận / mã trước đó).
  SELECT
    BOOL_OR(COALESCE(ii.la_dich_vu, false)),
    BOOL_OR(NOT COALESCE(ii.la_dich_vu, false))
  INTO v_has_service, v_has_goods
  FROM inventory_items ii
  WHERE ii.factory_id = p_factory_id
    AND ii.id IN (
      SELECT item_id FROM purchase_request_lines
      WHERE request_id = p_adjustment_id AND parent_line_id = p_root_line_id AND item_id IS NOT NULL
      UNION
      SELECT truoc_item_id FROM purchase_request_lines
      WHERE request_id = p_adjustment_id AND parent_line_id = p_root_line_id AND truoc_item_id IS NOT NULL
      UNION
      SELECT idl.item_id
      FROM inventory_document_lines idl
      JOIN inventory_documents d ON d.id = idl.document_id
      WHERE idl.purchase_request_line_id = p_root_line_id AND d.status = 'posted' AND idl.item_id IS NOT NULL
      UNION
      SELECT sc.item_id FROM purchase_service_completions sc WHERE sc.line_id = p_root_line_id AND sc.item_id IS NOT NULL
    );

  IF COALESCE(v_has_service, false) AND COALESCE(v_has_goods, false) THEN
    RAISE EXCEPTION 'Không đổi giữa vật tư và dịch vụ gia công.';
  END IF;

  -- Dịch vụ gia công: không có tồn kho.
  IF COALESCE(v_has_service, false) THEN
    -- Nếu không giữ mã cũ nào và chỉ có đúng 1 mã dịch vụ mới ⇒ đổi mã trên các lần xác nhận hoàn thành (tương thích 1-1).
    IF (SELECT COUNT(*) FROM purchase_request_lines WHERE request_id = p_adjustment_id AND parent_line_id = p_root_line_id) = 1 THEN
      SELECT item_id INTO v_single_target_id
      FROM purchase_request_lines
      WHERE request_id = p_adjustment_id AND parent_line_id = p_root_line_id
      LIMIT 1;
      SELECT * INTO v_new_item FROM inventory_items WHERE id = v_single_target_id AND factory_id = p_factory_id;
      IF FOUND THEN
        UPDATE purchase_service_completions
        SET item_id = v_new_item.id, item_name = v_new_item.name, unit = COALESCE(v_new_item.unit, unit)
        WHERE line_id = v_root.id AND item_id IS DISTINCT FROM v_new_item.id;
      END IF;
    END IF;
    RETURN 0;
  END IF;

  -- Thu thập nhu cầu nhận chuyển đổi tồn cho từng dòng đích (so_luong > net_received hiện tại của item đó).
  FOR al IN
    SELECT *
    FROM purchase_request_lines
    WHERE request_id = p_adjustment_id AND parent_line_id = p_root_line_id
    ORDER BY sort_order, id
  LOOP
    IF al.item_id IS NULL THEN CONTINUE; END IF;
    SELECT GREATEST(0, COALESCE(SUM(
      CASE
        WHEN d.document_type = 'import' THEN idl.quantity
        WHEN d.document_type = 'export' AND COALESCE(d.la_dieu_chinh, false) AND d.purchase_adjust_line_id IS NOT NULL THEN -idl.quantity
        ELSE 0
      END
    ), 0))
    INTO v_cur_rec
    FROM inventory_document_lines idl
    JOIN inventory_documents d ON d.id = idl.document_id
    WHERE idl.purchase_request_line_id = p_root_line_id
      AND d.status = 'posted'
      AND idl.item_id = al.item_id;

    v_need := GREATEST(0, COALESCE(al.so_luong, 0) - COALESCE(v_cur_rec, 0));
    IF v_need > 0 THEN
      v_target_ids := v_target_ids || al.id;
      v_target_needs := v_target_needs || v_need;
      v_total_need := v_total_need + v_need;
    END IF;
  END LOOP;

  IF v_total_need <= 0 THEN
    RETURN 0;
  END IF;

  SELECT full_name INTO v_actor_name FROM profiles WHERE id = p_actor_id;
  v_so_label := lpad(v_adj_req.so::text, 2, '0') || '/ĐNMVT (' || v_adj_req.nam || ')';

  -- Duyệt từng mã cũ đang có tồn đã nhập (net_received > keep_qty) trên dòng gốc.
  FOR oi IN
    SELECT
      idl.item_id,
      SUM(
        CASE
          WHEN d.document_type = 'import' THEN idl.quantity
          WHEN d.document_type = 'export' AND COALESCE(d.la_dieu_chinh, false) AND d.purchase_adjust_line_id IS NOT NULL THEN -idl.quantity
          ELSE 0
        END
      ) AS net_received
    FROM inventory_document_lines idl
    JOIN inventory_documents d ON d.id = idl.document_id
    WHERE idl.purchase_request_line_id = p_root_line_id
      AND d.status = 'posted'
      AND idl.item_id IS NOT NULL
    GROUP BY idl.item_id
    HAVING SUM(
      CASE
        WHEN d.document_type = 'import' THEN idl.quantity
        WHEN d.document_type = 'export' AND COALESCE(d.la_dieu_chinh, false) AND d.purchase_adjust_line_id IS NOT NULL THEN -idl.quantity
        ELSE 0
      END
    ) > 0
  LOOP
    EXIT WHEN v_total_need <= 0;

    SELECT COALESCE(SUM(so_luong), 0) INTO v_keep
    FROM purchase_request_lines
    WHERE request_id = p_adjustment_id
      AND parent_line_id = p_root_line_id
      AND item_id = oi.item_id;

    v_excess := GREATEST(0, oi.net_received - v_keep);
    IF v_excess <= 0 THEN CONTINUE; END IF;

    SELECT * INTO v_old_item FROM inventory_items WHERE id = oi.item_id AND factory_id = p_factory_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Vật tư cũ không còn trong danh mục kho.'; END IF;
    IF COALESCE(v_old_item.uses_shared_oil_stock, false) THEN
      RAISE EXCEPTION 'Vật tư dầu dùng chung bồn — không đổi mã sau nhập kho tự động được, xử lý bằng phiếu kho thủ công.';
    END IF;
    IF COALESCE(v_old_item.manages_lot, false) THEN
      RAISE EXCEPTION 'Vật tư quản lý theo lô — không đổi mã sau nhập kho tự động được, xử lý bằng phiếu kho thủ công.';
    END IF;

    -- Khoá toàn bộ dòng tồn mã cũ ở các kho đã nhập theo dòng gốc.
    PERFORM 1
    FROM inventory_stock_balances sb
    WHERE sb.factory_id = p_factory_id
      AND sb.item_id = v_old_item.id
      AND sb.warehouse_id IN (
        SELECT DISTINCT CASE WHEN d.document_type = 'import' THEN d.target_warehouse_id ELSE d.source_warehouse_id END
        FROM inventory_document_lines idl
        JOIN inventory_documents d ON d.id = idl.document_id
        WHERE idl.purchase_request_line_id = p_root_line_id
          AND d.status = 'posted'
          AND idl.item_id = v_old_item.id
      )
    FOR UPDATE;

    -- Kiểm tổng tồn khả dụng ở các kho đã nhập mã cũ >= SL cần chuyển.
    SELECT COALESCE(SUM(LEAST(wh.net_qty, GREATEST(0, COALESCE(sb.on_hand, 0)))), 0)
    INTO v_total_avail
    FROM (
      SELECT
        CASE WHEN d.document_type = 'import' THEN d.target_warehouse_id ELSE d.source_warehouse_id END AS warehouse_id,
        SUM(
          CASE
            WHEN d.document_type = 'import' THEN idl.quantity
            WHEN d.document_type = 'export' AND COALESCE(d.la_dieu_chinh, false) AND d.purchase_adjust_line_id IS NOT NULL THEN -idl.quantity
            ELSE 0
          END
        ) AS net_qty
      FROM inventory_document_lines idl
      JOIN inventory_documents d ON d.id = idl.document_id
      WHERE idl.purchase_request_line_id = p_root_line_id
        AND d.status = 'posted'
        AND idl.item_id = v_old_item.id
      GROUP BY 1
      HAVING SUM(
        CASE
          WHEN d.document_type = 'import' THEN idl.quantity
          WHEN d.document_type = 'export' AND COALESCE(d.la_dieu_chinh, false) AND d.purchase_adjust_line_id IS NOT NULL THEN -idl.quantity
          ELSE 0
        END
      ) > 0
    ) wh
    LEFT JOIN inventory_stock_balances sb
      ON sb.factory_id = p_factory_id AND sb.warehouse_id = wh.warehouse_id AND sb.item_id = v_old_item.id;

    v_to_move := LEAST(v_excess, v_total_need);
    IF v_total_avail + 0.000001 < v_to_move THEN
      RAISE EXCEPTION 'Không đủ tồn để đổi mã: "%" chỉ còn khả dụng % % tại các kho đã nhập nhưng cần xuất điều chỉnh %. Xử lý các phiếu xuất / biên bản đã dùng mã cũ hoặc nhập bù trước khi duyệt.',
        v_old_item.name, v_total_avail, COALESCE(v_old_item.unit, ''), v_to_move;
    END IF;

    -- Phân bổ SL chuyển qua các kho đã nhập (ưu tiên kho có tồn khả dụng lớn trước).
    FOR w IN
      SELECT
        wh.warehouse_id,
        wh.net_qty,
        wh.avg_price,
        LEAST(wh.net_qty, GREATEST(0, COALESCE(sb.on_hand, 0))) AS wh_avail
      FROM (
        SELECT
          CASE WHEN d.document_type = 'import' THEN d.target_warehouse_id ELSE d.source_warehouse_id END AS warehouse_id,
          SUM(
            CASE
              WHEN d.document_type = 'import' THEN idl.quantity
              WHEN d.document_type = 'export' AND COALESCE(d.la_dieu_chinh, false) AND d.purchase_adjust_line_id IS NOT NULL THEN -idl.quantity
              ELSE 0
            END
          ) AS net_qty,
          COALESCE(
            SUM(CASE WHEN d.document_type = 'import' THEN idl.quantity * COALESCE(idl.don_gia, 0) ELSE 0 END)
            / NULLIF(SUM(CASE WHEN d.document_type = 'import' THEN idl.quantity ELSE 0 END), 0),
            v_root.don_gia,
            0
          ) AS avg_price
        FROM inventory_document_lines idl
        JOIN inventory_documents d ON d.id = idl.document_id
        WHERE idl.purchase_request_line_id = p_root_line_id
          AND d.status = 'posted'
          AND idl.item_id = v_old_item.id
        GROUP BY 1
        HAVING SUM(
          CASE
            WHEN d.document_type = 'import' THEN idl.quantity
            WHEN d.document_type = 'export' AND COALESCE(d.la_dieu_chinh, false) AND d.purchase_adjust_line_id IS NOT NULL THEN -idl.quantity
            ELSE 0
          END
        ) > 0
      ) wh
      LEFT JOIN inventory_stock_balances sb
        ON sb.factory_id = p_factory_id AND sb.warehouse_id = wh.warehouse_id AND sb.item_id = v_old_item.id
      ORDER BY LEAST(wh.net_qty, GREATEST(0, COALESCE(sb.on_hand, 0))) DESC, wh.warehouse_id
    LOOP
      EXIT WHEN v_to_move <= 0;
      v_wh_take := LEAST(v_to_move, w.wh_avail);
      IF v_wh_take <= 0 THEN CONTINUE; END IF;

      SELECT * INTO v_wh FROM inventory_warehouses WHERE id = w.warehouse_id;

      FOR v_idx IN 1..COALESCE(array_length(v_target_ids, 1), 0) LOOP
        EXIT WHEN v_wh_take <= 0;
        IF v_target_needs[v_idx] <= 0 THEN CONTINUE; END IF;

        v_qty := LEAST(v_wh_take, v_target_needs[v_idx]);
        SELECT * INTO v_target_adj FROM purchase_request_lines WHERE id = v_target_ids[v_idx];
        SELECT * INTO v_new_item FROM inventory_items WHERE id = v_target_adj.item_id AND factory_id = p_factory_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'Vật tư mới không còn trong danh mục kho.'; END IF;
        IF COALESCE(v_new_item.uses_shared_oil_stock, false) THEN
          RAISE EXCEPTION 'Vật tư dầu dùng chung bồn — không đổi mã sau nhập kho tự động được, xử lý bằng phiếu kho thủ công.';
        END IF;
        IF COALESCE(v_new_item.manages_lot, false) THEN
          RAISE EXCEPTION 'Vật tư quản lý theo lô — không đổi mã sau nhập kho tự động được, xử lý bằng phiếu kho thủ công.';
        END IF;

        v_reason := 'Đổi mã theo phiếu điều chỉnh ' || v_so_label || ': '
                    || COALESCE(v_old_item.code, '?') || ' → ' || COALESCE(v_new_item.code, '?')
                    || ' (SL ' || trim(to_char(v_qty, 'FM999999999990.###')) || ')';

        -- 1) Phiếu XUẤT điều chỉnh mã cũ (gắn purchase_request_line_id để trừ net received mà giữ nguyên phiếu nhập gốc).
        PERFORM pg_advisory_xact_lock(hashtext('inv_export_code:' || p_factory_id::text || ':' || w.warehouse_id::text || ':' || v_date::text));
        SELECT COUNT(*) + 1 INTO v_seq FROM inventory_documents
        WHERE factory_id = p_factory_id AND document_type = 'export'
          AND source_warehouse_id = w.warehouse_id AND document_date = v_date;
        LOOP
          v_code := 'X-' || v_wh.code || '-' || to_char(v_date, 'DDMMYY') || '/' || lpad(v_seq::text, 3, '0');
          EXIT WHEN NOT EXISTS (SELECT 1 FROM inventory_documents WHERE factory_id = p_factory_id AND document_code = v_code);
          v_seq := v_seq + 1;
        END LOOP;

        INSERT INTO inventory_documents (
          factory_id, document_code, document_type, document_date, source_warehouse_id,
          requester_name, created_by, status, qr_value, notes,
          la_dieu_chinh, ly_do_dieu_chinh, dieu_chinh_boi, dieu_chinh_luc, purchase_adjust_line_id
        ) VALUES (
          p_factory_id, v_code, 'export', v_date, w.warehouse_id,
          v_actor_name, p_actor_id, 'draft',
          '/dashboard/inventory/print?type=export&code=' || replace(v_code, '/', '%2F'), v_reason,
          true, v_reason, p_actor_id, now(), v_target_adj.id
        ) RETURNING id INTO v_doc_out;

        INSERT INTO inventory_document_lines (
          factory_id, document_id, item_id, item_code, item_name, unit, specification, quantity,
          location_code, line_notes, image_urls, don_gia, loai_tien, purchase_request_line_id
        ) VALUES (
          p_factory_id, v_doc_out, v_old_item.id, v_old_item.code, v_old_item.name, COALESCE(v_old_item.unit, ''),
          v_old_item.specification, v_qty, v_wh.code, v_reason, '{}',
          round(COALESCE(w.avg_price, 0), 4), v_req.loai_tien, v_root.id
        );
        PERFORM * FROM inventory_post_export_document(p_factory_id, v_doc_out, p_actor_id);

        INSERT INTO purchase_receipts (
          factory_id, request_id, inventory_document_id, document_code, ngay, warehouse_id,
          nha_cung_cap, ghi_chu, image_urls, tong_tien, loai_tien, created_by
        ) VALUES (
          p_factory_id, v_req.id, v_doc_out, v_code, v_date, w.warehouse_id,
          NULL, v_reason, '{}', -round(v_qty * COALESCE(w.avg_price, 0), 2), v_req.loai_tien, p_actor_id
        );

        -- 2) Phiếu NHẬP điều chỉnh mã mới (gắn purchase_request_line_id & giá duyệt mới).
        PERFORM pg_advisory_xact_lock(hashtext('inv_import_code:' || p_factory_id::text || ':' || w.warehouse_id::text || ':' || v_date::text));
        SELECT COUNT(*) + 1 INTO v_seq FROM inventory_documents
        WHERE factory_id = p_factory_id AND document_type = 'import'
          AND target_warehouse_id = w.warehouse_id AND document_date = v_date;
        LOOP
          v_code := 'N-' || v_wh.code || '-' || to_char(v_date, 'DDMMYY') || '/' || lpad(v_seq::text, 3, '0');
          EXIT WHEN NOT EXISTS (SELECT 1 FROM inventory_documents WHERE factory_id = p_factory_id AND document_code = v_code);
          v_seq := v_seq + 1;
        END LOOP;

        INSERT INTO inventory_documents (
          factory_id, document_code, document_type, document_date, target_warehouse_id,
          requester_name, created_by, status, qr_value, notes,
          la_dieu_chinh, ly_do_dieu_chinh, dieu_chinh_boi, dieu_chinh_luc, purchase_adjust_line_id
        ) VALUES (
          p_factory_id, v_code, 'import', v_date, w.warehouse_id,
          v_actor_name, p_actor_id, 'draft',
          '/dashboard/inventory/print?type=import&code=' || replace(v_code, '/', '%2F'), v_reason,
          true, v_reason, p_actor_id, now(), v_target_adj.id
        ) RETURNING id INTO v_doc_in;

        INSERT INTO inventory_document_lines (
          factory_id, document_id, item_id, item_code, item_name, unit, specification, quantity,
          location_code, line_notes, image_urls, don_gia, loai_tien, purchase_request_line_id
        ) VALUES (
          p_factory_id, v_doc_in, v_new_item.id, v_new_item.code, v_new_item.name, COALESCE(v_new_item.unit, ''),
          v_new_item.specification, v_qty, v_wh.code, v_reason, '{}',
          v_target_adj.don_gia, v_req.loai_tien, v_root.id
        );
        PERFORM * FROM inventory_post_import_document(p_factory_id, v_doc_in, p_actor_id);

        INSERT INTO purchase_receipts (
          factory_id, request_id, inventory_document_id, document_code, ngay, warehouse_id,
          nha_cung_cap, ghi_chu, image_urls, tong_tien, loai_tien, created_by
        ) VALUES (
          p_factory_id, v_req.id, v_doc_in, v_code, v_date, w.warehouse_id,
          NULL, v_reason, '{}', round(v_qty * COALESCE(v_target_adj.don_gia, 0), 2), v_req.loai_tien, p_actor_id
        );

        v_target_needs[v_idx] := v_target_needs[v_idx] - v_qty;
        v_wh_take := v_wh_take - v_qty;
        v_to_move := v_to_move - v_qty;
        v_total_need := v_total_need - v_qty;
        v_count := v_count + 2;
        v_moved_summary := v_moved_summary || (
          COALESCE(v_old_item.code, '?') || ' → ' || COALESCE(v_new_item.code, '?')
          || ' (' || trim(to_char(v_qty, 'FM999999999990.###')) || ' tại kho ' || v_wh.code || ')'
        );
      END LOOP;
    END LOOP;
  END LOOP;

  IF v_count > 0 THEN
    INSERT INTO purchase_request_logs (request_id, factory_id, user_id, hanh_dong, noi_dung)
    VALUES (
      v_req.id, p_factory_id, p_actor_id, 'doi_ma_sau_nhap',
      'Điều chỉnh ' || v_so_label || ': ' || array_to_string(v_moved_summary, '; ')
      || ' — đã tạo ' || v_count || ' phiếu kho điều chỉnh tồn'
    );
  END IF;

  RETURN v_count;
END;
$$;

REVOKE EXECUTE ON FUNCTION purchase_apply_root_line_adjustment(UUID, UUID, UUID, UUID) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION purchase_apply_root_line_adjustment(UUID, UUID, UUID, UUID) TO service_role;

-- Giữ RPC cũ 3 tham số để tương thích ngược — ủy quyền về purchase_apply_root_line_adjustment.
CREATE OR REPLACE FUNCTION purchase_apply_item_change(
  p_factory_id UUID,
  p_adjust_line_id UUID,
  p_actor_id UUID
)
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_adj RECORD;
BEGIN
  SELECT request_id, parent_line_id INTO v_adj
  FROM purchase_request_lines
  WHERE id = p_adjust_line_id AND factory_id = p_factory_id;
  IF NOT FOUND OR v_adj.parent_line_id IS NULL THEN
    RETURN 0;
  END IF;
  RETURN purchase_apply_root_line_adjustment(p_factory_id, v_adj.request_id, v_adj.parent_line_id, p_actor_id);
END;
$$;

REVOKE EXECUTE ON FUNCTION purchase_apply_item_change(UUID, UUID, UUID) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION purchase_apply_item_change(UUID, UUID, UUID) TO service_role;

-- ── 4. Ghi nhận mua + nhập kho (hỗ trợ dòng đã tách theo item_id / effective_line_id) ──
CREATE OR REPLACE FUNCTION purchase_receive(
  p_factory_id UUID,
  p_request_id UUID,
  p_actor_id UUID,
  p_actor_name TEXT,
  p_warehouse_id UUID,
  p_document_date DATE,
  p_source_name TEXT,
  p_note TEXT,
  p_image_urls TEXT[],
  p_lines JSONB
)
RETURNS TABLE (out_document_id UUID, out_document_code TEXT, out_status TEXT)
LANGUAGE plpgsql
AS $$
DECLARE
  v_req purchase_requests%ROWTYPE;
  v_wh inventory_warehouses%ROWTYPE;
  v_item inventory_items%ROWTYPE;
  v_eff RECORD;
  v_in JSONB;
  v_line_id UUID;
  v_item_id UUID;
  v_eff_line_id UUID;
  v_qty NUMERIC;
  v_price NUMERIC;
  v_lot TEXT;
  v_exp DATE;
  v_doc_id UUID;
  v_code TEXT;
  v_seq INTEGER;
  v_total NUMERIC := 0;
  v_seen_keys TEXT[] := '{}';
  v_key TEXT;
  v_status TEXT;
  v_url TEXT;
  v_i INTEGER := 0;
BEGIN
  SELECT * INTO v_req FROM purchase_requests
  WHERE id = p_request_id AND factory_id = p_factory_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy phiếu đề nghị.'; END IF;
  IF v_req.loai <> 'goc' THEN RAISE EXCEPTION 'Phiếu điều chỉnh không nhập kho trực tiếp — nhập theo phiếu gốc.'; END IF;
  IF v_req.trang_thai NOT IN ('da_duyet', 'dang_mua') THEN
    RAISE EXCEPTION 'Phiếu ở trạng thái "%" — chỉ phiếu đã duyệt / đang mua mới ghi nhận mua được.', v_req.trang_thai;
  END IF;

  SELECT * INTO v_wh FROM inventory_warehouses WHERE id = p_warehouse_id AND factory_id = p_factory_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Kho nhập không hợp lệ.'; END IF;

  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'Chưa có dòng vật tư nào để nhập.';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('inv_import_code:' || p_factory_id::text || ':' || p_warehouse_id::text || ':' || p_document_date::text));
  SELECT COUNT(*) + 1 INTO v_seq FROM inventory_documents
  WHERE factory_id = p_factory_id AND document_type = 'import'
    AND target_warehouse_id = p_warehouse_id AND document_date = p_document_date;
  LOOP
    v_code := 'N-' || v_wh.code || '-' || to_char(p_document_date, 'DDMMYY') || '/' || lpad(v_seq::text, 3, '0');
    EXIT WHEN NOT EXISTS (SELECT 1 FROM inventory_documents WHERE factory_id = p_factory_id AND document_code = v_code);
    v_seq := v_seq + 1;
  END LOOP;

  INSERT INTO inventory_documents (
    factory_id, document_code, document_type, document_date, target_warehouse_id,
    source_name, requester_name, created_by, status, qr_value, notes
  ) VALUES (
    p_factory_id, v_code, 'import', p_document_date, p_warehouse_id,
    NULLIF(trim(COALESCE(p_source_name, '')), ''), p_actor_name, p_actor_id, 'draft',
    '/dashboard/inventory/print?type=import&code=' || replace(v_code, '/', '%2F'),
    trim('Nhập theo đề nghị mua số ' || lpad(v_req.so::text, 2, '0') || '/ĐNMVT (' || v_req.nam || ')'
      || COALESCE('. ' || NULLIF(trim(COALESCE(p_note, '')), ''), ''))
  ) RETURNING id INTO v_doc_id;

  FOR v_in IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
    v_line_id := (v_in ->> 'line_id')::UUID;
    v_item_id := NULLIF(v_in ->> 'item_id', '')::UUID;
    v_eff_line_id := NULLIF(v_in ->> 'effective_line_id', '')::UUID;
    v_qty := COALESCE((v_in ->> 'quantity')::NUMERIC, 0);
    v_price := COALESCE((v_in ->> 'don_gia')::NUMERIC, 0);
    v_lot := NULLIF(trim(COALESCE(v_in ->> 'lot_no', '')), '');
    v_exp := NULLIF(v_in ->> 'expiry_date', '')::DATE;

    PERFORM 1 FROM purchase_request_lines WHERE id = v_line_id AND request_id = p_request_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Dòng vật tư không thuộc phiếu này.'; END IF;

    SELECT * INTO v_eff
    FROM purchase_effective_lines(p_request_id) e
    WHERE e.root_line_id = v_line_id
      AND (v_eff_line_id IS NULL OR e.effective_line_id = v_eff_line_id)
      AND (v_item_id IS NULL OR e.item_id = v_item_id)
    LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy dòng vật tư hiệu lực tương ứng.'; END IF;

    v_key := v_eff.effective_line_id::TEXT;
    IF v_key = ANY(v_seen_keys) THEN RAISE EXCEPTION 'Một dòng vật tư bị gửi 2 lần.'; END IF;
    v_seen_keys := v_seen_keys || v_key;

    IF v_eff.pending_adjust THEN
      RAISE EXCEPTION 'Vật tư "%" đang có phiếu điều chỉnh chưa duyệt — chờ duyệt xong mới nhập.', v_eff.item_name;
    END IF;
    IF v_qty <= 0 THEN RAISE EXCEPTION 'Vật tư "%": số lượng phải lớn hơn 0.', v_eff.item_name; END IF;
    IF v_price < 0 THEN RAISE EXCEPTION 'Vật tư "%": đơn giá không hợp lệ.', v_eff.item_name; END IF;
    IF v_eff.received + v_qty > v_eff.so_luong THEN
      RAISE EXCEPTION 'Vật tư "%": nhập % vượt số lượng duyệt còn lại % (đã nhập %/%). Phần mua thêm phải lập phiếu đề nghị mới.',
        v_eff.item_name, v_qty, v_eff.so_luong - v_eff.received, v_eff.received, v_eff.so_luong;
    END IF;
    IF v_eff.don_gia > 0 AND abs(v_price - v_eff.don_gia) > v_eff.don_gia * 0.10 + 0.000001 THEN
      RAISE EXCEPTION 'Vật tư "%": đơn giá % lệch % so với giá duyệt % — cần lập phiếu điều chỉnh trước khi nhập.',
        v_eff.item_name, v_price,
        round(((v_price - v_eff.don_gia) / v_eff.don_gia * 100)::NUMERIC, 1)::TEXT || ' phần trăm',
        v_eff.don_gia;
    END IF;

    SELECT * INTO v_item FROM inventory_items WHERE id = v_eff.item_id AND factory_id = p_factory_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Vật tư "%" không còn trong danh mục kho.', v_eff.item_name; END IF;
    IF COALESCE(v_item.manages_lot, false) AND v_lot IS NULL THEN
      RAISE EXCEPTION 'Vật tư "%" quản lý theo lô — bắt buộc nhập số lô.', v_item.name;
    END IF;

    INSERT INTO inventory_document_lines (
      factory_id, document_id, item_id, item_code, item_name, unit, specification, quantity,
      lot_no, expiry_date, location_code, line_notes, image_urls, don_gia, loai_tien, purchase_request_line_id
    ) VALUES (
      p_factory_id, v_doc_id, v_item.id, v_item.code, v_item.name, COALESCE(v_item.unit, v_eff.unit, ''),
      v_item.specification, v_qty, v_lot, v_exp, v_wh.code,
      NULLIF(trim(COALESCE(v_in ->> 'note', '')), ''), '{}', v_price, v_req.loai_tien, v_line_id
    );
    v_total := v_total + v_qty * v_price;
  END LOOP;

  PERFORM * FROM inventory_post_import_document(p_factory_id, v_doc_id, p_actor_id);

  IF p_image_urls IS NOT NULL THEN
    FOREACH v_url IN ARRAY p_image_urls LOOP
      INSERT INTO inventory_document_attachments (factory_id, document_id, file_path, sort_order)
      VALUES (p_factory_id, v_doc_id, v_url, v_i);
      v_i := v_i + 1;
    END LOOP;
  END IF;

  INSERT INTO purchase_receipts (
    factory_id, request_id, inventory_document_id, document_code, ngay, warehouse_id,
    nha_cung_cap, ghi_chu, image_urls, tong_tien, loai_tien, created_by
  ) VALUES (
    p_factory_id, p_request_id, v_doc_id, v_code, p_document_date, p_warehouse_id,
    NULLIF(trim(COALESCE(p_source_name, '')), ''), NULLIF(trim(COALESCE(p_note, '')), ''),
    COALESCE(p_image_urls, '{}'), round(v_total, 2), v_req.loai_tien, p_actor_id
  );

  v_status := purchase_recompute_request(p_request_id);
  RETURN QUERY SELECT v_doc_id, v_code, v_status;
END;
$$;

REVOKE EXECUTE ON FUNCTION purchase_receive(UUID, UUID, UUID, TEXT, UUID, DATE, TEXT, TEXT, TEXT[], JSONB) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION purchase_receive(UUID, UUID, UUID, TEXT, UUID, DATE, TEXT, TEXT, TEXT[], JSONB) TO service_role;

-- ── 5. Xác nhận hoàn thành dịch vụ (hỗ trợ dòng đã tách) ───────────────────
CREATE OR REPLACE FUNCTION purchase_complete_service(
  p_factory_id UUID,
  p_request_id UUID,
  p_actor_id UUID,
  p_ngay DATE,
  p_source_name TEXT,
  p_note TEXT,
  p_image_urls TEXT[],
  p_lines JSONB
)
RETURNS TABLE (out_count INTEGER, out_total NUMERIC, out_status TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req purchase_requests%ROWTYPE;
  v_eff RECORD;
  v_in JSONB;
  v_line_id UUID;
  v_item_id UUID;
  v_eff_line_id UUID;
  v_qty NUMERIC;
  v_price NUMERIC;
  v_is_service BOOLEAN;
  v_seen_keys TEXT[] := '{}';
  v_key TEXT;
  v_total NUMERIC := 0;
  v_count INTEGER := 0;
  v_status TEXT;
BEGIN
  SELECT * INTO v_req FROM purchase_requests
  WHERE id = p_request_id AND factory_id = p_factory_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy phiếu đề nghị.'; END IF;
  IF v_req.loai <> 'goc' THEN RAISE EXCEPTION 'Phiếu điều chỉnh không xác nhận trực tiếp — xác nhận theo phiếu gốc.'; END IF;
  IF v_req.trang_thai NOT IN ('da_duyet', 'dang_mua') THEN
    RAISE EXCEPTION 'Phiếu ở trạng thái "%" — chỉ phiếu đã duyệt / đang mua mới xác nhận hoàn thành được.', v_req.trang_thai;
  END IF;
  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
    RAISE EXCEPTION 'Chưa có dòng dịch vụ nào để xác nhận.';
  END IF;

  FOR v_in IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
    v_line_id := (v_in ->> 'line_id')::UUID;
    v_item_id := NULLIF(v_in ->> 'item_id', '')::UUID;
    v_eff_line_id := NULLIF(v_in ->> 'effective_line_id', '')::UUID;
    v_qty := COALESCE((v_in ->> 'quantity')::NUMERIC, 0);
    v_price := COALESCE((v_in ->> 'don_gia')::NUMERIC, 0);

    PERFORM 1 FROM purchase_request_lines WHERE id = v_line_id AND request_id = p_request_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Dòng không thuộc phiếu này.'; END IF;

    SELECT * INTO v_eff
    FROM purchase_effective_lines(p_request_id) e
    WHERE e.root_line_id = v_line_id
      AND (v_eff_line_id IS NULL OR e.effective_line_id = v_eff_line_id)
      AND (v_item_id IS NULL OR e.item_id = v_item_id)
    LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy dòng dịch vụ hiệu lực tương ứng.'; END IF;

    v_key := v_eff.effective_line_id::TEXT;
    IF v_key = ANY(v_seen_keys) THEN RAISE EXCEPTION 'Một dòng dịch vụ bị gửi 2 lần.'; END IF;
    v_seen_keys := v_seen_keys || v_key;

    SELECT COALESCE(la_dich_vu, false) INTO v_is_service FROM inventory_items WHERE id = v_eff.item_id;
    IF NOT COALESCE(v_is_service, false) THEN
      RAISE EXCEPTION '"%" không phải dịch vụ gia công — dùng "Ghi nhận mua" để nhập kho.', v_eff.item_name;
    END IF;
    IF v_eff.pending_adjust THEN
      RAISE EXCEPTION '"%" đang có phiếu điều chỉnh chưa duyệt — chờ duyệt xong mới xác nhận.', v_eff.item_name;
    END IF;
    IF v_qty <= 0 THEN RAISE EXCEPTION '"%": số lượng phải lớn hơn 0.', v_eff.item_name; END IF;
    IF v_price < 0 THEN RAISE EXCEPTION '"%": đơn giá không hợp lệ.', v_eff.item_name; END IF;
    IF v_eff.received + v_qty > v_eff.so_luong THEN
      RAISE EXCEPTION '"%": xác nhận % vượt số lượng duyệt còn lại % (đã xong %/%).',
        v_eff.item_name, v_qty, v_eff.so_luong - v_eff.received, v_eff.received, v_eff.so_luong;
    END IF;
    IF v_eff.don_gia > 0 AND abs(v_price - v_eff.don_gia) > v_eff.don_gia * 0.10 + 0.000001 THEN
      RAISE EXCEPTION '"%": đơn giá % lệch quá 10 phần trăm so với giá duyệt % — cần lập phiếu điều chỉnh trước.',
        v_eff.item_name, v_price, v_eff.don_gia;
    END IF;

    INSERT INTO purchase_service_completions (
      factory_id, request_id, line_id, item_id, item_name, unit, so_luong, don_gia, loai_tien,
      ngay, nha_cung_cap, ghi_chu, image_urls, created_by
    ) VALUES (
      p_factory_id, p_request_id, v_line_id, v_eff.item_id, v_eff.item_name, v_eff.unit, v_qty, v_price, v_req.loai_tien,
      p_ngay, NULLIF(trim(COALESCE(p_source_name, '')), ''),
      NULLIF(trim(COALESCE(v_in ->> 'note', p_note, '')), ''),
      COALESCE(p_image_urls, '{}'), p_actor_id
    );
    v_total := v_total + v_qty * v_price;
    v_count := v_count + 1;
  END LOOP;

  v_status := purchase_recompute_request(p_request_id);
  RETURN QUERY SELECT v_count, round(v_total, 2), v_status;
END;
$$;

REVOKE EXECUTE ON FUNCTION purchase_complete_service(UUID, UUID, UUID, DATE, TEXT, TEXT, TEXT[], JSONB) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION purchase_complete_service(UUID, UUID, UUID, DATE, TEXT, TEXT, TEXT[], JSONB) TO service_role;

-- ── 6. Sửa giá thực tế & áp giá điều chỉnh (lọc theo item_id) ───────────────
CREATE OR REPLACE FUNCTION purchase_update_actual_price(
  p_factory_id UUID,
  p_request_id UUID,
  p_kind TEXT,
  p_target_id UUID,
  p_new_price NUMERIC,
  p_check_limit BOOLEAN DEFAULT true
)
RETURNS TABLE (out_old_price NUMERIC, out_line_id UUID, out_item_name TEXT, out_label TEXT)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_req purchase_requests%ROWTYPE;
  v_eff RECORD;
  v_old NUMERIC;
  v_line UUID;
  v_item_id UUID;
  v_doc UUID;
  v_doc_type TEXT;
  v_label TEXT;
  v_name TEXT;
BEGIN
  SELECT * INTO v_req FROM purchase_requests
  WHERE id = p_request_id AND factory_id = p_factory_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy phiếu đề nghị.'; END IF;
  IF v_req.loai <> 'goc' THEN RAISE EXCEPTION 'Chỉ sửa giá trên phiếu đề nghị gốc.'; END IF;
  IF v_req.trang_thai = 'huy' THEN RAISE EXCEPTION 'Phiếu đã huỷ.'; END IF;
  IF p_new_price IS NULL OR p_new_price <= 0 THEN RAISE EXCEPTION 'Đơn giá mới phải lớn hơn 0.'; END IF;

  IF p_kind = 'receipt' THEN
    SELECT idl.don_gia, idl.purchase_request_line_id, idl.item_id, idl.document_id, d.document_type, d.document_code, idl.item_name
      INTO v_old, v_line, v_item_id, v_doc, v_doc_type, v_label, v_name
    FROM inventory_document_lines idl
    JOIN inventory_documents d ON d.id = idl.document_id
    JOIN purchase_request_lines prl ON prl.id = idl.purchase_request_line_id
    WHERE idl.id = p_target_id AND d.factory_id = p_factory_id AND prl.request_id = p_request_id
    FOR UPDATE OF idl;
    IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy dòng nhập kho thuộc phiếu này.'; END IF;
    IF v_doc_type <> 'import' THEN RAISE EXCEPTION 'Chỉ sửa giá dòng phiếu nhập kho.'; END IF;
    IF (SELECT status FROM inventory_documents WHERE id = v_doc) <> 'posted' THEN
      RAISE EXCEPTION 'Phiếu nhập kho % không ở trạng thái đã ghi sổ.', v_label;
    END IF;
  ELSIF p_kind = 'service' THEN
    SELECT sc.don_gia, sc.line_id, sc.item_id, sc.ngay::TEXT, sc.item_name
      INTO v_old, v_line, v_item_id, v_label, v_name
    FROM purchase_service_completions sc
    WHERE sc.id = p_target_id AND sc.request_id = p_request_id AND sc.factory_id = p_factory_id
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy lần xác nhận gia công thuộc phiếu này.'; END IF;
  ELSE
    RAISE EXCEPTION 'Loại không hợp lệ: %', p_kind;
  END IF;

  SELECT * INTO v_eff
  FROM purchase_effective_lines(p_request_id) e
  WHERE e.root_line_id = v_line
    AND (v_item_id IS NULL OR e.item_id = v_item_id)
  LIMIT 1;
  IF p_check_limit AND FOUND AND v_eff.don_gia > 0 AND abs(p_new_price - v_eff.don_gia) > v_eff.don_gia * 0.10 + 0.000001 THEN
    RAISE EXCEPTION '"%": đơn giá % lệch quá 10 phần trăm so với giá duyệt % — lập phiếu điều chỉnh giá.',
      v_name, p_new_price, v_eff.don_gia;
  END IF;

  IF p_kind = 'receipt' THEN
    UPDATE inventory_document_lines SET don_gia = p_new_price WHERE id = p_target_id;
    UPDATE purchase_receipts pr SET tong_tien = (
      SELECT round(COALESCE(SUM(l.quantity * COALESCE(l.don_gia, 0)), 0), 2)
      FROM inventory_document_lines l WHERE l.document_id = v_doc
    ) WHERE pr.inventory_document_id = v_doc AND pr.request_id = p_request_id;
  ELSE
    UPDATE purchase_service_completions SET don_gia = p_new_price WHERE id = p_target_id;
  END IF;

  RETURN QUERY SELECT v_old, v_line, v_name, v_label;
END;
$$;

REVOKE EXECUTE ON FUNCTION purchase_update_actual_price(UUID, UUID, TEXT, UUID, NUMERIC, BOOLEAN) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION purchase_update_actual_price(UUID, UUID, TEXT, UUID, NUMERIC, BOOLEAN) TO service_role;

DROP FUNCTION IF EXISTS purchase_apply_line_price(UUID, UUID, UUID, NUMERIC);

CREATE OR REPLACE FUNCTION purchase_apply_line_price(
  p_factory_id UUID,
  p_request_id UUID,
  p_line_id UUID,
  p_price NUMERIC,
  p_item_id UUID DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count INTEGER := 0;
  v_n INTEGER;
  v_doc RECORD;
BEGIN
  PERFORM 1 FROM purchase_request_lines
  WHERE id = p_line_id AND request_id = p_request_id AND factory_id = p_factory_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Dòng không thuộc phiếu này.'; END IF;
  IF p_price IS NULL OR p_price <= 0 THEN RAISE EXCEPTION 'Đơn giá mới phải lớn hơn 0.'; END IF;

  FOR v_doc IN
    SELECT DISTINCT idl.document_id, d.document_type, COALESCE(d.la_dieu_chinh, false) AS la_dieu_chinh
    FROM inventory_document_lines idl
    JOIN inventory_documents d ON d.id = idl.document_id
    WHERE idl.purchase_request_line_id = p_line_id
      AND d.status = 'posted'
      AND (p_item_id IS NULL OR idl.item_id = p_item_id)
      AND idl.don_gia IS DISTINCT FROM p_price
  LOOP
    UPDATE inventory_document_lines SET don_gia = p_price
    WHERE document_id = v_doc.document_id
      AND purchase_request_line_id = p_line_id
      AND (p_item_id IS NULL OR item_id = p_item_id);
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_count := v_count + v_n;

    UPDATE purchase_receipts pr SET tong_tien = (
      SELECT CASE
        WHEN v_doc.document_type = 'export' AND v_doc.la_dieu_chinh
          THEN -round(COALESCE(SUM(l.quantity * COALESCE(l.don_gia, 0)), 0), 2)
        ELSE round(COALESCE(SUM(l.quantity * COALESCE(l.don_gia, 0)), 0), 2)
      END
      FROM inventory_document_lines l WHERE l.document_id = v_doc.document_id
    ) WHERE pr.inventory_document_id = v_doc.document_id AND pr.request_id = p_request_id;
  END LOOP;

  UPDATE purchase_service_completions SET don_gia = p_price
  WHERE line_id = p_line_id
    AND request_id = p_request_id
    AND (p_item_id IS NULL OR item_id = p_item_id)
    AND don_gia IS DISTINCT FROM p_price;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_count + v_n;
END;
$$;

REVOKE EXECUTE ON FUNCTION purchase_apply_line_price(UUID, UUID, UUID, NUMERIC, UUID) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION purchase_apply_line_price(UUID, UUID, UUID, NUMERIC, UUID) TO service_role;

-- ── 7. Phân bổ dòng cho biên bản bảo trì (chọn đúng dòng hiệu lực khi đã tách) ──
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
    RAISE EXCEPTION 'Phiếu %/ĐNMVT chưa được duyệt hoặc đã huỷ — chưa gắn được biên bản', lpad(v_req.so::text, 2, '0');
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
     AND m.nguon = CASE WHEN v_is_dv THEN 'gia_cong' ELSE 'ben_ngoai' END;
  IF v_need <= 0 THEN
    RAISE EXCEPTION 'Biên bản % không có dòng % "%"', v_rec.ma_bb,
      CASE WHEN v_is_dv THEN 'Gia công ngoài' ELSE 'Mua ngoài' END, v_eff.item_name;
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

-- Kiểm chứng sau khi chạy:
--   SELECT proname, pg_get_function_identity_arguments(oid) FROM pg_proc
--   WHERE proname IN (
--     'purchase_effective_lines', 'purchase_effective_lines_bulk', 'purchase_recompute_request',
--     'purchase_apply_root_line_adjustment', 'purchase_apply_item_change',
--     'purchase_receive', 'purchase_complete_service',
--     'purchase_update_actual_price', 'purchase_apply_line_price', 'purchase_allocate_line'
--   )
--   ORDER BY proname;
