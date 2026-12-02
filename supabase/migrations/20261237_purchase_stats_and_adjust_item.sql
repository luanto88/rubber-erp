-- ============================================================
-- 2026-12-02 — Đợt 2 GĐ3: Đề nghị mua
--   1. purchase_effective_lines_bulk — thông số hiệu lực của NHIỀU phiếu trong 1 lần gọi (bỏ N+1
--      ở danh sách + tab Thống kê). Thân y hệt purchase_effective_lines bản 20261023 + cột request_id.
--   2. purchase_recompute_request(p_request_id, p_reopen_closed DEFAULT false) — thay bản 1 tham số.
--      DROP bản cũ TRƯỚC để mọi lời gọi 1 tham số (trigger trg_purchase_on_inventory_doc_status,
--      purchase_receive, purchase_complete_service…) không bị lỗi "function is not unique".
--      p_reopen_closed = true (chỉ luồng duyệt phiếu điều chỉnh): phiếu Đóng mà SL hiệu lực > đã nhận
--      ⇒ mở lại mua tiếp (dang_mua / da_duyet) + nhật ký "mo_lai_sau_dieu_chinh".
--      Mọi CREATE OR REPLACE hàm này về sau CHÉP TỪ FILE NÀY.
--   3. purchase_can_view — thêm lap_boi_id (người lập nháp hộ từ biên bản).
--   4. inventory_documents.purchase_adjust_line_id + RPC purchase_apply_item_change — đổi mã vật tư của
--      dòng ĐÃ nhập kho bằng CẶP PHIẾU ĐIỀU CHỈNH TỒN (Xuất mã cũ + Nhập mã mới, la_dieu_chinh = true),
--      không sửa thẳng phiếu nhập đã ghi sổ. Idempotent theo dòng phiếu điều chỉnh.
-- Chỉ service_role. Chạy thủ công trên Supabase SQL Editor TRƯỚC deploy. Idempotent.
-- ============================================================

-- ── 1. Thông số hiệu lực hàng loạt ──────────────────────────
CREATE OR REPLACE FUNCTION purchase_effective_lines_bulk(p_request_ids UUID[])
RETURNS TABLE (
  request_id UUID, root_line_id UUID, item_id UUID, item_code TEXT, item_name TEXT, unit TEXT,
  so_luong NUMERIC, don_gia NUMERIC, received NUMERIC, adjusted BOOLEAN, pending_adjust BOOLEAN
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    l.request_id,
    l.id,
    COALESCE(a.item_id, l.item_id),
    COALESCE(a.item_code, l.item_code),
    COALESCE(a.item_name, l.item_name),
    COALESCE(a.unit, l.unit),
    COALESCE(a.so_luong, l.so_luong),
    COALESCE(a.don_gia, l.don_gia),
    COALESCE((
      SELECT SUM(idl.quantity)
      FROM inventory_document_lines idl
      JOIN inventory_documents d ON d.id = idl.document_id
      WHERE idl.purchase_request_line_id = l.id AND d.status = 'posted'
    ), 0)
    + COALESCE((
      SELECT SUM(sc.so_luong) FROM purchase_service_completions sc WHERE sc.line_id = l.id
    ), 0),
    a.id IS NOT NULL,
    EXISTS (
      SELECT 1 FROM purchase_request_lines pl
      JOIN purchase_requests pr ON pr.id = pl.request_id
      WHERE pl.parent_line_id = l.id AND pr.loai = 'dieu_chinh'
        AND pr.trang_thai IN ('nhap', 'cho_ky', 'tra_ve')
    )
  FROM purchase_request_lines l
  LEFT JOIN LATERAL (
    SELECT al.id, al.item_id, al.item_code, al.item_name, al.unit, al.so_luong, al.don_gia
    FROM purchase_request_lines al
    JOIN purchase_requests ar ON ar.id = al.request_id
    WHERE al.parent_line_id = l.id AND ar.loai = 'dieu_chinh' AND ar.trang_thai = 'hoan_tat'
    ORDER BY ar.ngay_duyet DESC NULLS LAST, ar.created_at DESC
    LIMIT 1
  ) a ON true
  WHERE l.request_id = ANY(p_request_ids)
  ORDER BY l.request_id, l.sort_order
$$;

REVOKE EXECUTE ON FUNCTION purchase_effective_lines_bulk(UUID[]) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION purchase_effective_lines_bulk(UUID[]) TO service_role;

-- ── 2. Tính lại "đã mua" + trạng thái phiếu gốc (2 tham số) ─
DROP FUNCTION IF EXISTS purchase_recompute_request(UUID);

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

  FOR r IN SELECT * FROM purchase_effective_lines(p_request_id) LOOP
    v_has_line := true;
    UPDATE purchase_request_lines SET sl_da_mua = r.received WHERE id = r.root_line_id;
    IF r.received > 0 THEN v_any := true; END IF;
    IF r.received < r.so_luong THEN v_all_full := false; END IF;
  END LOOP;

  IF NOT v_has_line THEN RETURN v_status; END IF;

  -- Phiếu Đóng chỉ mở lại khi gọi từ luồng duyệt phiếu điều chỉnh (tăng SL).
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

-- ── 3. Quyền xem: thêm người lập nháp hộ ────────────────────
CREATE OR REPLACE FUNCTION purchase_can_view(p_request_id UUID, p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM purchase_requests r
    WHERE r.id = p_request_id
      AND (r.nguoi_de_nghi_id = p_user_id
        OR r.giam_doc_user_id = p_user_id
        OR r.ke_toan_user_id = p_user_id
        OR r.created_by = p_user_id
        OR r.lap_boi_id = p_user_id)
  )
$$;

-- ── 4. Đổi mã vật tư sau khi đã nhập kho ────────────────────
ALTER TABLE inventory_documents ADD COLUMN IF NOT EXISTS purchase_adjust_line_id UUID
  REFERENCES purchase_request_lines(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_inventory_documents_purchase_adjust_line
  ON inventory_documents(purchase_adjust_line_id) WHERE purchase_adjust_line_id IS NOT NULL;

-- Áp đổi mã cho 1 DÒNG phiếu điều chỉnh đã duyệt (parent_line_id = dòng gốc, truoc_item_id = mã cũ,
-- item_id = mã mới, don_gia = giá mới). Trả số phiếu kho đã tạo (0 = không cần / đã áp trước đó).
-- Mỗi kho đã nhập mã cũ theo dòng gốc: kiểm tồn mã cũ ≥ SL đã nhập tại kho (khoá dòng tồn) ⇒ gỡ liên kết
-- dòng nhập cũ ⇒ tạo + ghi sổ phiếu Xuất mã cũ ⇒ tạo + ghi sổ phiếu Nhập mã mới (liên kết dòng gốc)
-- ⇒ purchase_receipts cho phiếu nhập mới + tính lại tong_tien phiếu nhập cũ (chỉ dòng còn liên kết).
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
  v_adj purchase_request_lines%ROWTYPE;
  v_adj_req purchase_requests%ROWTYPE;
  v_root purchase_request_lines%ROWTYPE;
  v_req purchase_requests%ROWTYPE;
  v_old_item inventory_items%ROWTYPE;
  v_new_item inventory_items%ROWTYPE;
  v_wh inventory_warehouses%ROWTYPE;
  v_actor_name TEXT;
  v_so_label TEXT;
  v_reason TEXT;
  v_date DATE := (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::DATE;
  v_on_hand NUMERIC;
  v_old_docs UUID[];
  v_doc_out UUID;
  v_doc_in UUID;
  v_code TEXT;
  v_seq INTEGER;
  v_count INTEGER := 0;
  w RECORD;
  v_doc UUID;
BEGIN
  SELECT * INTO v_adj FROM purchase_request_lines WHERE id = p_adjust_line_id AND factory_id = p_factory_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy dòng phiếu điều chỉnh.'; END IF;
  IF v_adj.parent_line_id IS NULL OR v_adj.truoc_item_id IS NULL OR v_adj.item_id IS NULL
     OR v_adj.truoc_item_id = v_adj.item_id THEN
    RETURN 0;
  END IF;

  -- Idempotent: đã có phiếu kho tạo cho dòng điều chỉnh này ⇒ không tạo lần 2.
  IF EXISTS (SELECT 1 FROM inventory_documents WHERE purchase_adjust_line_id = p_adjust_line_id) THEN
    RETURN 0;
  END IF;

  SELECT * INTO v_adj_req FROM purchase_requests WHERE id = v_adj.request_id;
  SELECT * INTO v_root FROM purchase_request_lines WHERE id = v_adj.parent_line_id FOR UPDATE;
  SELECT * INTO v_req FROM purchase_requests WHERE id = v_root.request_id AND factory_id = p_factory_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy phiếu đề nghị gốc.'; END IF;

  SELECT * INTO v_old_item FROM inventory_items WHERE id = v_adj.truoc_item_id AND factory_id = p_factory_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Vật tư cũ không còn trong danh mục kho.'; END IF;
  SELECT * INTO v_new_item FROM inventory_items WHERE id = v_adj.item_id AND factory_id = p_factory_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Vật tư mới không còn trong danh mục kho.'; END IF;

  -- Dịch vụ gia công: không có tồn kho — chỉ đổi mã trên các lần xác nhận hoàn thành.
  IF COALESCE(v_old_item.la_dich_vu, false) OR COALESCE(v_new_item.la_dich_vu, false) THEN
    IF COALESCE(v_old_item.la_dich_vu, false) <> COALESCE(v_new_item.la_dich_vu, false) THEN
      RAISE EXCEPTION 'Không đổi giữa vật tư và dịch vụ gia công.';
    END IF;
    UPDATE purchase_service_completions
    SET item_id = v_new_item.id, item_name = v_new_item.name, unit = COALESCE(v_new_item.unit, unit)
    WHERE line_id = v_root.id;
    RETURN 0;
  END IF;

  IF COALESCE(v_old_item.uses_shared_oil_stock, false) OR COALESCE(v_new_item.uses_shared_oil_stock, false) THEN
    RAISE EXCEPTION 'Vật tư dầu dùng chung bồn — không đổi mã sau nhập kho được, xử lý bằng phiếu kho thủ công.';
  END IF;
  IF COALESCE(v_old_item.manages_lot, false) OR COALESCE(v_new_item.manages_lot, false) THEN
    RAISE EXCEPTION 'Vật tư quản lý theo lô — không đổi mã sau nhập kho tự động được, xử lý bằng phiếu kho thủ công.';
  END IF;

  SELECT full_name INTO v_actor_name FROM profiles WHERE id = p_actor_id;
  v_so_label := lpad(v_adj_req.so::text, 2, '0') || '/ĐNMVT (' || v_adj_req.nam || ')';
  v_reason := 'Đổi mã theo phiếu điều chỉnh ' || v_so_label || ': ' || COALESCE(v_old_item.code, '?')
              || ' → ' || COALESCE(v_new_item.code, '?');

  FOR w IN
    SELECT d.target_warehouse_id AS warehouse_id, SUM(idl.quantity) AS qty
    FROM inventory_document_lines idl
    JOIN inventory_documents d ON d.id = idl.document_id
    WHERE idl.purchase_request_line_id = v_root.id AND d.status = 'posted' AND d.document_type = 'import'
      AND idl.item_id = v_old_item.id
    GROUP BY d.target_warehouse_id
    HAVING SUM(idl.quantity) > 0
  LOOP
    SELECT * INTO v_wh FROM inventory_warehouses WHERE id = w.warehouse_id;

    SELECT on_hand INTO v_on_hand FROM inventory_stock_balances
    WHERE factory_id = p_factory_id AND warehouse_id = w.warehouse_id AND item_id = v_old_item.id
    FOR UPDATE;
    IF COALESCE(v_on_hand, 0) < w.qty THEN
      RAISE EXCEPTION 'Không đủ tồn để đổi mã: kho % chỉ còn % % "%" nhưng cần xuất điều chỉnh %. Xử lý các phiếu xuất / biên bản đã dùng mã cũ hoặc nhập bù trước khi duyệt.',
        v_wh.code, COALESCE(v_on_hand, 0), COALESCE(v_old_item.unit, ''), v_old_item.name, w.qty;
    END IF;

    -- Gỡ liên kết dòng nhập cũ TRƯỚC khi ghi sổ phiếu mới (tránh trigger tính "đã mua" cộng đôi).
    SELECT array_agg(DISTINCT idl.document_id) INTO v_old_docs
    FROM inventory_document_lines idl
    JOIN inventory_documents d ON d.id = idl.document_id
    WHERE idl.purchase_request_line_id = v_root.id AND d.status = 'posted'
      AND d.target_warehouse_id = w.warehouse_id AND idl.item_id = v_old_item.id;
    UPDATE inventory_document_lines idl SET purchase_request_line_id = NULL
    FROM inventory_documents d
    WHERE d.id = idl.document_id AND idl.purchase_request_line_id = v_root.id AND d.status = 'posted'
      AND d.target_warehouse_id = w.warehouse_id AND idl.item_id = v_old_item.id;

    -- Phiếu XUẤT mã cũ.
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
      true, v_reason, p_actor_id, now(), p_adjust_line_id
    ) RETURNING id INTO v_doc_out;
    INSERT INTO inventory_document_lines (
      factory_id, document_id, item_id, item_code, item_name, unit, specification, quantity,
      location_code, line_notes, image_urls
    ) VALUES (
      p_factory_id, v_doc_out, v_old_item.id, v_old_item.code, v_old_item.name, COALESCE(v_old_item.unit, ''),
      v_old_item.specification, w.qty, v_wh.code, v_reason, '{}'
    );
    PERFORM * FROM inventory_post_export_document(p_factory_id, v_doc_out, p_actor_id);

    -- Phiếu NHẬP mã mới (liên kết dòng gốc ⇒ "Đã mua" giữ nguyên).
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
      true, v_reason, p_actor_id, now(), p_adjust_line_id
    ) RETURNING id INTO v_doc_in;
    INSERT INTO inventory_document_lines (
      factory_id, document_id, item_id, item_code, item_name, unit, specification, quantity,
      location_code, line_notes, image_urls, don_gia, loai_tien, purchase_request_line_id
    ) VALUES (
      p_factory_id, v_doc_in, v_new_item.id, v_new_item.code, v_new_item.name, COALESCE(v_new_item.unit, ''),
      v_new_item.specification, w.qty, v_wh.code, v_reason, '{}', v_adj.don_gia, v_req.loai_tien, v_root.id
    );
    PERFORM * FROM inventory_post_import_document(p_factory_id, v_doc_in, p_actor_id);

    INSERT INTO purchase_receipts (
      factory_id, request_id, inventory_document_id, document_code, ngay, warehouse_id,
      nha_cung_cap, ghi_chu, image_urls, tong_tien, loai_tien, created_by
    ) VALUES (
      p_factory_id, v_req.id, v_doc_in, v_code, v_date, w.warehouse_id,
      NULL, v_reason, '{}', round(w.qty * COALESCE(v_adj.don_gia, 0), 2), v_req.loai_tien, p_actor_id
    );

    -- Phiếu nhập cũ: tổng tiền chỉ còn các dòng vẫn liên kết đề nghị.
    IF v_old_docs IS NOT NULL THEN
      FOREACH v_doc IN ARRAY v_old_docs LOOP
        UPDATE purchase_receipts pr SET tong_tien = (
          SELECT round(COALESCE(SUM(l.quantity * COALESCE(l.don_gia, 0)), 0), 2)
          FROM inventory_document_lines l
          WHERE l.document_id = v_doc AND l.purchase_request_line_id IS NOT NULL
        ) WHERE pr.inventory_document_id = v_doc AND pr.request_id = v_req.id;
      END LOOP;
    END IF;

    v_count := v_count + 2;
  END LOOP;

  INSERT INTO purchase_request_logs (request_id, factory_id, user_id, hanh_dong, noi_dung)
  VALUES (v_req.id, p_factory_id, p_actor_id, 'doi_ma_sau_nhap',
          v_reason || CASE WHEN v_count > 0 THEN ' — đã tạo ' || v_count || ' phiếu kho điều chỉnh tồn' ELSE '' END);
  RETURN v_count;
END;
$$;

REVOKE EXECUTE ON FUNCTION purchase_apply_item_change(UUID, UUID, UUID) FROM PUBLIC;
GRANT  EXECUTE ON FUNCTION purchase_apply_item_change(UUID, UUID, UUID) TO service_role;

-- Kiểm chứng:
--   SELECT proname, pg_get_function_identity_arguments(oid) FROM pg_proc
--   WHERE proname IN ('purchase_recompute_request', 'purchase_effective_lines_bulk', 'purchase_apply_item_change');
--   (purchase_recompute_request phải còn ĐÚNG 1 dòng: p_request_id uuid, p_reopen_closed boolean)
