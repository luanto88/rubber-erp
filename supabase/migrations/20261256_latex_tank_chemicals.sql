-- 2026-12-11 — Dây chuyền Mủ nước Đợt 2B + Sửa sau test 2A:
-- 1) Ràng buộc pH trong khoảng 1–14 và pH sau HAS <= pH đầu (cả Cài đặt & latex_tank_save)
-- 2) NH3 cấp xe trên Điều xe Mủ nước → latex_tank_trucks.nh3_cap_xe_kg (chặn vượt lượng đã cấp quy chuẩn 10%)
-- 3) Hóa chất tổ đánh đông: latex_chemical_config (kho tổ KDD), latex_chemical_slots (5 khe, LP152 mặc định PR005),
--    latex_tank_chemicals, latex_tanks.chem_issue_doc_id
-- 4) Chặn huỷ tay phiếu X-HO-* từ module Kho (mirror X-BT-* của Bảo trì)
-- 5) RPC service_role: latex_tank_issue_chemicals (kiểm tồn KDD + huỷ phiếu cũ + lập & ghi sổ X-HO trong 1 transaction)
--    và latex_tank_cancel_chemicals (huỷ X-HO khi xoá hồ).
-- Chạy tay trên Supabase SQL Editor SAU 20261255, TRƯỚC deploy. Idempotent.
-- Mọi CREATE OR REPLACE latex_tank_save về sau PHẢI chép từ file này (20261256).

-- ─────────────────────────── 1. Ràng buộc pH 1–14 & pH sau <= pH đầu ───────────────────────────
ALTER TABLE latex_ph_dau_rows DROP CONSTRAINT IF EXISTS latex_ph_dau_rows_ph_min_check;
ALTER TABLE latex_ph_dau_rows ADD CONSTRAINT latex_ph_dau_rows_ph_min_check CHECK (ph_min >= 1 AND ph_min <= 14);

ALTER TABLE latex_ph_dau_rows DROP CONSTRAINT IF EXISTS latex_ph_dau_rows_ph_sau_has_min_check;
ALTER TABLE latex_ph_dau_rows ADD CONSTRAINT latex_ph_dau_rows_ph_sau_has_min_check
  CHECK (ph_sau_has_min IS NULL OR (ph_sau_has_min >= 1 AND ph_sau_has_min <= 14));

ALTER TABLE latex_ph_dau_rows DROP CONSTRAINT IF EXISTS latex_ph_dau_rows_ph_order_chk;
ALTER TABLE latex_ph_dau_rows ADD CONSTRAINT latex_ph_dau_rows_ph_order_chk
  CHECK (ph_sau_has_min IS NULL OR ph_sau_has_min <= ph_min);

-- ─────────────────────────── 2. NH3 cấp xe trên latex_tank_trucks ───────────────────────────
ALTER TABLE latex_tank_trucks ADD COLUMN IF NOT EXISTS nh3_cap_xe_kg NUMERIC(12,3) NOT NULL DEFAULT 0;
ALTER TABLE latex_tank_trucks DROP CONSTRAINT IF EXISTS latex_tank_trucks_nh3_cap_xe_chk;
ALTER TABLE latex_tank_trucks ADD CONSTRAINT latex_tank_trucks_nh3_cap_xe_chk CHECK (nh3_cap_xe_kg >= 0);

-- Quy đổi lượng NH3 cấp cho chuyến xe trên Điều xe về nồng độ chuẩn (mặc định 10%).
CREATE OR REPLACE FUNCTION latex_trip_nh3_cap_10_kg(
  p_factory_id UUID,
  p_trip_ref   TEXT,
  p_std_c_pct  NUMERIC DEFAULT 10
)
RETURNS NUMERIC
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    ROUND(
      COALESCE(NULLIF(replace(btrim(COALESCE(r->>'nh3_cap', '')), ',', '.'), '')::numeric, 0)
      * COALESCE(NULLIF(replace(btrim(COALESCE(r->>'nh3_c_pct', '')), ',', '.'), '')::numeric, COALESCE(p_std_c_pct, 10))
      / NULLIF(COALESCE(p_std_c_pct, 10), 0),
      3
    ),
    0
  )
  FROM dispatch_entries e
  CROSS JOIN LATERAL jsonb_array_elements(COALESCE(e.rows, '[]'::jsonb)) r
  WHERE e.factory_id = p_factory_id
    AND e.id::text = split_part(p_trip_ref, '::', 1)
    AND COALESCE(NULLIF(r->>'row_id', ''), r->>'uid') = split_part(p_trip_ref, '::', 2)
  LIMIT 1
$$;

-- ─────────────────────────── 3. Cấu hình Kho tổ & Khe hóa chất ───────────────────────────
CREATE TABLE IF NOT EXISTS latex_chemical_config (
  factory_id        UUID PRIMARY KEY REFERENCES factories(id),
  chem_warehouse_id UUID NULL REFERENCES inventory_warehouses(id) ON DELETE SET NULL,
  updated_by        UUID NULL REFERENCES auth.users(id),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS latex_chemical_slots (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  factory_id      UUID NOT NULL REFERENCES factories(id),
  slot_code       TEXT NOT NULL CHECK (slot_code IN ('acid_formic', 'nh3_10', 'meta_10', 'has', 'lp152')),
  label           TEXT NOT NULL,
  default_item_id UUID NULL REFERENCES inventory_items(id) ON DELETE SET NULL,
  alt_item_ids    UUID[] NOT NULL DEFAULT '{}',
  default_c_pct   NUMERIC(6,2) NULL,
  default_open    BOOLEAN NOT NULL DEFAULT false,
  cv_only         BOOLEAN NOT NULL DEFAULT false,
  sort_order      INTEGER NOT NULL DEFAULT 0,
  updated_by      UUID NULL REFERENCES auth.users(id),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (factory_id, slot_code)
);

CREATE TABLE IF NOT EXISTS latex_tank_chemicals (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  factory_id   UUID NOT NULL REFERENCES factories(id),
  tank_id      UUID NOT NULL REFERENCES latex_tanks(id) ON DELETE CASCADE,
  slot_code    TEXT NOT NULL CHECK (slot_code IN ('acid_formic', 'nh3_10', 'meta_10', 'has', 'lp152')),
  item_id      UUID NOT NULL REFERENCES inventory_items(id),
  c_pct        NUMERIC(6,2) NULL,
  su_dung_kg   NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (su_dung_kg >= 0),
  do_ho_kg     NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (do_ho_kg >= 0),
  cap_xe_kg    NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (cap_xe_kg >= 0),
  lo_hc        TEXT NULL,
  issue_doc_id UUID NULL REFERENCES inventory_documents(id) ON DELETE SET NULL,
  sort_order   INTEGER NOT NULL DEFAULT 0,
  updated_by   UUID NULL REFERENCES auth.users(id),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tank_id, slot_code)
);
CREATE INDEX IF NOT EXISTS idx_latex_tank_chemicals_tank ON latex_tank_chemicals (tank_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_latex_tank_chemicals_factory ON latex_tank_chemicals (factory_id, item_id);

ALTER TABLE latex_tanks ADD COLUMN IF NOT EXISTS chem_issue_doc_id UUID NULL REFERENCES inventory_documents(id) ON DELETE SET NULL;

ALTER TABLE latex_chemical_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE latex_chemical_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE latex_tank_chemicals ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['latex_chemical_config', 'latex_chemical_slots'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO authenticated USING (factory_id = public.current_profile_factory_id())', t || '_select', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_insert', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR INSERT TO authenticated WITH CHECK (factory_id = public.current_profile_factory_id() AND (public.current_profile_is_admin() OR public.current_profile_has_permission(''settings.manage_config'')))', t || '_insert', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_update', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR UPDATE TO authenticated USING (factory_id = public.current_profile_factory_id() AND (public.current_profile_is_admin() OR public.current_profile_has_permission(''settings.manage_config''))) WITH CHECK (factory_id = public.current_profile_factory_id())', t || '_update', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_delete', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR DELETE TO authenticated USING (factory_id = public.current_profile_factory_id() AND (public.current_profile_is_admin() OR public.current_profile_has_permission(''settings.manage_config'')))', t || '_delete', t);
  END LOOP;
END $$;

DROP POLICY IF EXISTS latex_tank_chemicals_select ON latex_tank_chemicals;
CREATE POLICY latex_tank_chemicals_select ON latex_tank_chemicals FOR SELECT TO authenticated
  USING (factory_id = public.current_profile_factory_id());

-- Seed 5 khe hóa chất mặc định cho từng nhà máy (mặc định mở: NH3 10%, Meta 10%, HAS; LP152 tự gắn mã PR005 nếu có)
DO $$
DECLARE
  f         RECORD;
  v_pr005   UUID;
BEGIN
  FOR f IN SELECT id FROM factories LOOP
    INSERT INTO latex_chemical_config (factory_id) VALUES (f.id) ON CONFLICT (factory_id) DO NOTHING;
    SELECT id INTO v_pr005 FROM inventory_items
      WHERE factory_id = f.id AND upper(btrim(code)) = 'PR005' LIMIT 1;

    INSERT INTO latex_chemical_slots (factory_id, slot_code, label, default_item_id, default_c_pct, default_open, cv_only, sort_order) VALUES
      (f.id, 'acid_formic', 'Acid formic',            NULL,    NULL, false, false, 1),
      (f.id, 'nh3_10',      'Amoniac NH3 10%',        NULL,    10,   true,  false, 2),
      (f.id, 'meta_10',     'Metabisulfit (Meta) 10%',NULL,    10,   true,  false, 3),
      (f.id, 'has',         'HAS',                    NULL,    NULL, true,  true,  4),
      (f.id, 'lp152',       'LP152 / PR005',          v_pr005, NULL, false, true,  5)
    ON CONFLICT (factory_id, slot_code) DO NOTHING;
  END LOOP;
END $$;

-- ─────────────────────────── 4. Cập nhật latex_tank_save (chép từ 20261255 + pH 1–14 + NH3 cấp xe) ───────────────────────────
CREATE OR REPLACE FUNCTION latex_tank_save(p_payload JSONB)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_factory    UUID := public.current_profile_factory_id();
  v_uid        UUID := auth.uid();
  v_is_admin   BOOLEAN := public.current_profile_is_admin();
  v_tank_id    UUID := NULLIF(p_payload->>'id', '')::uuid;
  v_tank       latex_tanks%ROWTYPE;
  v_ngan_id    UUID;
  v_status     TEXT;
  v_ngay       DATE := (p_payload->>'ngay_danh_dong')::date;
  v_ma_ho      TEXT := upper(btrim(COALESCE(p_payload->>'vi_tri', '')));
  v_nguon      TEXT := btrim(COALESCE(p_payload->>'nguon_goc', ''));
  v_ph_dau     NUMERIC := NULLIF(p_payload->>'ph_dau', '')::numeric;
  v_ph_has     NUMERIC := NULLIF(p_payload->>'ph_co_has', '')::numeric;
  v_ph_trough  NUMERIC;
  v_truck      JSONB;
  v_trough     JSONB;
  v_ref        TEXT;
  v_refs       TEXT[] := ARRAY[]::TEXT[];
  v_fresh      NUMERIC;
  v_kl         NUMERIC;
  v_drc_nm     NUMERIC;
  v_drc_qc     NUMERIC;
  v_nh3_use    NUMERIC;
  v_nh3_cap10  NUMERIC;
  v_nh3_other  NUMERIC;
  v_std_nh3_c  NUMERIC;
  v_lech_max   NUMERIC;
  v_ma         TEXT;
  v_mas        TEXT[] := ARRAY[]::TEXT[];
  v_dup_ho     TEXT;
  v_idx        INTEGER := 0;
  v_tong_tuoi  NUMERIC := 0;
  v_tong_kho   NUMERIC := 0;
BEGIN
  IF v_uid IS NULL OR v_factory IS NULL THEN RAISE EXCEPTION 'Phiên đăng nhập không hợp lệ.'; END IF;
  IF NOT latex_can_edit(v_tank_id IS NULL) THEN RAISE EXCEPTION 'Bạn không có quyền lưu hồ.'; END IF;
  IF v_ngay IS NULL THEN RAISE EXCEPTION 'Thiếu ngày đánh đông.'; END IF;
  IF v_ma_ho = '' OR char_length(v_ma_ho) > 10 THEN RAISE EXCEPTION 'Vị trí hồ 1–10 ký tự (vd H11).'; END IF;

  -- Kiểm tra pH trong khoảng 1–14 và pH sau HAS <= pH đầu
  IF v_ph_dau IS NOT NULL AND (v_ph_dau < 1 OR v_ph_dau > 14) THEN
    RAISE EXCEPTION 'pH đầu phải trong khoảng 1 – 14.';
  END IF;
  IF v_ph_has IS NOT NULL AND (v_ph_has < 1 OR v_ph_has > 14) THEN
    RAISE EXCEPTION 'pH có HAS phải trong khoảng 1 – 14.';
  END IF;
  IF v_ph_dau IS NOT NULL AND v_ph_has IS NOT NULL AND v_ph_has > v_ph_dau + 0.0001 THEN
    RAISE EXCEPTION 'pH có HAS không được cao hơn pH đầu.';
  END IF;

  -- Đọc ngưỡng lệch DRC theo phiên bản hiệu lực tại ngày đánh đông
  SELECT drc_lech_max INTO v_lech_max
  FROM latex_threshold_versions
  WHERE factory_id = v_factory AND ap_dung_tu <= v_ngay
  ORDER BY ap_dung_tu DESC
  LIMIT 1;
  IF v_lech_max IS NULL THEN
    SELECT drc_lech_max INTO v_lech_max
    FROM latex_threshold_versions
    WHERE factory_id = v_factory
    ORDER BY ap_dung_tu ASC
    LIMIT 1;
  END IF;
  v_lech_max := COALESCE(v_lech_max, 0.50);

  SELECT COALESCE(default_c_pct, 10) INTO v_std_nh3_c
  FROM latex_chemical_slots
  WHERE factory_id = v_factory AND slot_code = 'nh3_10'
  LIMIT 1;
  v_std_nh3_c := COALESCE(NULLIF(v_std_nh3_c, 0), 10);

  IF v_tank_id IS NOT NULL THEN
    SELECT * INTO v_tank FROM latex_tanks WHERE id = v_tank_id AND factory_id = v_factory FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy hồ.'; END IF;
    v_ngan_id := v_tank.ngan_id;
    SELECT trang_thai INTO v_status FROM ngans WHERE id = v_ngan_id FOR UPDATE;
    IF v_status IN ('Đang sản xuất', 'Đã sản xuất') AND NOT v_is_admin THEN
      RAISE EXCEPTION 'Hồ đang / đã sản xuất — chỉ admin được sửa.';
    END IF;
    IF v_status = 'Đóng' AND NOT v_is_admin THEN
      RAISE EXCEPTION 'Hồ đã đóng — mở lại (admin) trước khi sửa.';
    END IF;
  END IF;

  IF EXISTS (SELECT 1 FROM latex_tanks
             WHERE factory_id = v_factory AND ngay_danh_dong = v_ngay AND upper(btrim(vi_tri)) = v_ma_ho
               AND id IS DISTINCT FROM v_tank_id) THEN
    RAISE EXCEPTION '% ngày % đã có.', v_ma_ho, to_char(v_ngay, 'DD/MM/YYYY');
  END IF;

  -- Xe: nguồn gốc + chuyến còn trong Điều xe + lệch DRC NM/QLCL + NH3 dùng không vượt NH3 cấp trên Điều xe
  FOR v_truck IN SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'trucks', '[]'::jsonb)) LOOP
    v_ref := btrim(COALESCE(v_truck->>'trip_ref', ''));
    IF v_ref = '' THEN RAISE EXCEPTION 'Xe chưa gắn chuyến Điều xe.'; END IF;
    IF v_ref = ANY(v_refs) THEN RAISE EXCEPTION 'Một chuyến chỉ được thêm 1 lần trong hồ.'; END IF;
    v_refs := v_refs || v_ref;
    v_kl := NULLIF(v_truck->>'khoi_luong_kg', '')::numeric;
    IF v_kl IS NULL OR v_kl <= 0 THEN RAISE EXCEPTION 'KL tươi của xe % phải lớn hơn 0.', COALESCE(v_truck->>'so_xe', ''); END IF;
    IF latex_nguon_group(v_truck->>'nguon_goc') <> latex_nguon_group(v_nguon) THEN
      RAISE EXCEPTION 'Xe % khác nguồn gốc với hồ.', COALESCE(v_truck->>'so_xe', '');
    END IF;
    v_fresh := latex_trip_fresh_kg(v_factory, v_ref);
    IF v_fresh IS NULL THEN RAISE EXCEPTION 'Chuyến của xe % không còn trong Điều xe.', COALESCE(v_truck->>'so_xe', ''); END IF;
    v_drc_nm := NULLIF(v_truck->>'drc_nha_may_pct', '')::numeric;
    v_drc_qc := NULLIF(v_truck->>'drc_qlcl_pct', '')::numeric;
    IF v_drc_nm IS NOT NULL AND v_drc_qc IS NOT NULL AND abs(v_drc_nm - v_drc_qc) > v_lech_max + 0.0001 THEN
      RAISE EXCEPTION 'Xe % c%: DRC NM % và DRC QLCL % lệch quá % — kiểm tra lại trước khi lưu.',
        COALESCE(v_truck->>'so_xe', ''), COALESCE(v_truck->>'chuyen', ''), v_drc_nm, v_drc_qc, v_lech_max;
    END IF;
    v_nh3_use := COALESCE(NULLIF(v_truck->>'nh3_cap_xe_kg', '')::numeric, 0);
    IF v_nh3_use < 0 THEN
      RAISE EXCEPTION 'Xe % c%: NH3 sử dụng không được âm.', COALESCE(v_truck->>'so_xe', ''), COALESCE(v_truck->>'chuyen', '');
    END IF;
    IF v_nh3_use > 0 THEN
      v_nh3_cap10 := COALESCE(latex_trip_nh3_cap_10_kg(v_factory, v_ref, v_std_nh3_c), 0);
      SELECT COALESCE(SUM(tr.nh3_cap_xe_kg), 0) INTO v_nh3_other
      FROM latex_tank_trucks tr
      WHERE tr.factory_id = v_factory AND tr.trip_ref = v_ref AND tr.tank_id IS DISTINCT FROM v_tank_id;
      IF v_nh3_other + v_nh3_use > v_nh3_cap10 + 0.001 THEN
        RAISE EXCEPTION 'Xe % c%: NH3 sử dụng (% kg quy 10%%) vượt quá lượng còn lại được cấp trên Điều xe (% / % kg quy 10%%).',
          COALESCE(v_truck->>'so_xe', ''), COALESCE(v_truck->>'chuyen', ''),
          ROUND(v_nh3_use, 3), ROUND(GREATEST(0, v_nh3_cap10 - v_nh3_other), 3), ROUND(v_nh3_cap10, 3);
      END IF;
    END IF;
    v_tong_tuoi := v_tong_tuoi + v_kl;
    v_tong_kho := v_tong_kho + ROUND(v_kl * COALESCE(v_drc_nm, 0) / 100, 2);
  END LOOP;

  -- Số mương thực tế + pH đánh đông 1–14
  FOR v_trough IN SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'troughs', '[]'::jsonb)) LOOP
    v_ph_trough := NULLIF(v_trough->>'ph_danh_dong', '')::numeric;
    IF v_ph_trough IS NOT NULL AND (v_ph_trough < 1 OR v_ph_trough > 14) THEN
      RAISE EXCEPTION 'pH đánh đông của % phải trong khoảng 1 – 14.', COALESCE(v_trough->>'so_muong', 'mương');
    END IF;
    IF COALESCE((v_trough->>'la_bot')::boolean, false) THEN CONTINUE; END IF;
    v_ma := upper(btrim(COALESCE(v_trough->>'ma_muong', '')));
    IF v_ma = '' THEN RAISE EXCEPTION 'Nhập số mương thực tế cho %.', COALESCE(v_trough->>'so_muong', 'mương'); END IF;
    IF v_ma = ANY(v_mas) THEN RAISE EXCEPTION 'Số mương % bị trùng trong hồ.', v_ma; END IF;
    v_mas := v_mas || v_ma;
    SELECT t.ma_ho INTO v_dup_ho
    FROM latex_tank_troughs tr JOIN latex_tanks t ON t.id = tr.tank_id
    WHERE tr.factory_id = v_factory AND NOT tr.la_bot AND upper(btrim(tr.ma_muong)) = v_ma
      AND t.ngay_danh_dong = v_ngay AND t.id IS DISTINCT FROM v_tank_id
    LIMIT 1;
    IF v_dup_ho IS NOT NULL THEN
      RAISE EXCEPTION 'Mương % đã dùng cho % cùng ngày đánh đông.', v_ma, v_dup_ho;
    END IF;
  END LOOP;

  -- ngans (Hồ)
  IF v_ngan_id IS NULL THEN
    INSERT INTO ngans (factory_id, ma_ngan, ten_ngan, loai_nl, ngay_bd, trang_thai, trips, tong_tuoi, tong_kho, ghi_chu, la_ho)
    VALUES (v_factory, v_ma_ho || ' · ' || to_char(v_ngay, 'DD/MM/YY'), v_ma_ho, 'Mủ nước', v_ngay, 'Đang nhận',
            to_jsonb(v_refs), v_tong_tuoi, v_tong_kho, NULLIF(v_nguon, ''), true)
    RETURNING id INTO v_ngan_id;
  ELSE
    UPDATE ngans SET ma_ngan = v_ma_ho || ' · ' || to_char(v_ngay, 'DD/MM/YY'), ten_ngan = v_ma_ho,
      ngay_bd = v_ngay, trips = to_jsonb(v_refs), tong_tuoi = v_tong_tuoi, tong_kho = v_tong_kho,
      ghi_chu = NULLIF(v_nguon, ''), updated_at = now()
    WHERE id = v_ngan_id;
  END IF;

  IF v_tank_id IS NULL THEN
    INSERT INTO latex_tanks (factory_id, ngan_id, ngay_danh_dong, vi_tri, ma_ho, created_by, updated_by)
    VALUES (v_factory, v_ngan_id, v_ngay, v_ma_ho, v_ma_ho, v_uid, v_uid)
    RETURNING id INTO v_tank_id;
  END IF;

  UPDATE latex_tanks SET
    ngay_danh_dong = v_ngay, vi_tri = v_ma_ho, ma_ho = v_ma_ho,
    csr_du_kien = NULLIF(btrim(COALESCE(p_payload->>'csr_du_kien', '')), ''),
    nguon_goc = v_nguon,
    the_tich_lit = NULLIF(p_payload->>'the_tich_lit', '')::numeric,
    drc_ho_pct = NULLIF(p_payload->>'drc_ho_pct', '')::numeric,
    c_formic_pct = NULLIF(p_payload->>'c_formic_pct', '')::numeric,
    ph_dau = v_ph_dau,
    ph_co_has = v_ph_has,
    mooney_test_nhanh = NULLIF(p_payload->>'mooney_test_nhanh', '')::numeric,
    process_param_id = NULLIF(p_payload->>'process_param_id', '')::uuid,
    nhiet_do_dau_1 = NULLIF(p_payload->>'nhiet_do_dau_1', '')::numeric,
    nhiet_do_dau_2 = NULLIF(p_payload->>'nhiet_do_dau_2', '')::numeric,
    thoi_gian_say = NULLIF(p_payload->>'thoi_gian_say', '')::numeric,
    cong_suat_tan_gio = NULLIF(p_payload->>'cong_suat_tan_gio', '')::numeric,
    gio_bat_dau_rot = NULLIF(p_payload->>'gio_bat_dau_rot', '')::timestamptz,
    gio_ket_thuc_rot = NULLIF(p_payload->>'gio_ket_thuc_rot', '')::timestamptz,
    so_muong = COALESCE(NULLIF(p_payload->>'so_muong', '')::int, 0),
    gio_can_du_kien_1 = NULLIF(p_payload->>'gio_can_du_kien_1', '')::timestamptz,
    ghi_chu = NULLIF(btrim(COALESCE(p_payload->>'ghi_chu', '')), ''),
    updated_by = v_uid, updated_at = now()
  WHERE id = v_tank_id;

  DELETE FROM latex_tank_trucks WHERE tank_id = v_tank_id;
  v_idx := 0;
  FOR v_truck IN SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'trucks', '[]'::jsonb)) LOOP
    v_idx := v_idx + 1;
    INSERT INTO latex_tank_trucks (factory_id, tank_id, trip_ref, ngay, so_xe, chuyen, nguon_goc, khoi_luong_kg,
      drc_nha_may_pct, drc_qlcl_pct, nh3_cap_xe_kg, sort_order)
    VALUES (v_factory, v_tank_id, btrim(v_truck->>'trip_ref'), NULLIF(v_truck->>'ngay', '')::date,
            NULLIF(v_truck->>'so_xe', ''), NULLIF(v_truck->>'chuyen', '')::int, btrim(COALESCE(v_truck->>'nguon_goc', '')),
            (v_truck->>'khoi_luong_kg')::numeric, NULLIF(v_truck->>'drc_nha_may_pct', '')::numeric,
            NULLIF(v_truck->>'drc_qlcl_pct', '')::numeric,
            COALESCE(NULLIF(v_truck->>'nh3_cap_xe_kg', '')::numeric, 0), v_idx);
  END LOOP;

  DELETE FROM latex_tank_troughs WHERE tank_id = v_tank_id;
  v_idx := 0;
  FOR v_trough IN SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'troughs', '[]'::jsonb)) LOOP
    v_idx := v_idx + 1;
    INSERT INTO latex_tank_troughs (factory_id, tank_id, so_muong, ma_muong, la_bot, thoi_luong_rot_phut, gio_danh_dong,
      kl_uoc_tinh_kg, gio_can_du_kien, ph_danh_dong, gio_can_thuc_te, ghi_chu, sort_order)
    VALUES (v_factory, v_tank_id, COALESCE(NULLIF(v_trough->>'so_muong', ''), 'M' || v_idx),
      NULLIF(upper(btrim(COALESCE(v_trough->>'ma_muong', ''))), ''),
      COALESCE((v_trough->>'la_bot')::boolean, false),
      NULLIF(v_trough->>'thoi_luong_rot_phut', '')::numeric, NULLIF(v_trough->>'gio_danh_dong', '')::timestamptz,
      NULLIF(v_trough->>'kl_uoc_tinh_kg', '')::numeric, NULLIF(v_trough->>'gio_can_du_kien', '')::timestamptz,
      NULLIF(v_trough->>'ph_danh_dong', '')::numeric, NULLIF(v_trough->>'gio_can_thuc_te', '')::timestamptz,
      NULLIF(btrim(COALESCE(v_trough->>'ghi_chu', '')), ''), v_idx);
  END LOOP;

  RETURN v_tank_id;
END;
$$;

-- ─────────────────────────── 5. Chặn huỷ tay phiếu xuất X-HO-* từ module Kho ───────────────────────────
-- Chép nguyên từ 20261130_maintenance_issue_doc_cancel_guard.sql, bổ sung chặn X-HO-*.
CREATE OR REPLACE FUNCTION public.inventory_cancel_document(
  p_factory_id UUID, p_document_id UUID, p_cancelled_by UUID, p_cancel_reason TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_doc RECORD;
BEGIN
  IF NOT public.inventory_rpc_is_trusted_caller() THEN
    IF auth.uid() IS NULL THEN
      RAISE EXCEPTION 'Chưa đăng nhập — không huỷ được phiếu kho.' USING ERRCODE = '42501';
    END IF;
    IF p_factory_id IS DISTINCT FROM public.current_profile_factory_id() THEN
      RAISE EXCEPTION 'Không được huỷ phiếu kho của nhà máy khác.' USING ERRCODE = '42501';
    END IF;
    IF p_cancelled_by IS DISTINCT FROM auth.uid() THEN
      RAISE EXCEPTION 'Người huỷ phải là chính tài khoản đang đăng nhập.' USING ERRCODE = '42501';
    END IF;

    SELECT d.id, d.document_code
      INTO v_doc
    FROM public.inventory_documents d
    WHERE d.id = p_document_id AND d.factory_id = p_factory_id;

    IF v_doc.id IS NULL THEN
      RAISE EXCEPTION 'Không tìm thấy phiếu kho.' USING ERRCODE = '42501';
    END IF;

    IF COALESCE(v_doc.document_code, '') LIKE 'X-BT-%' THEN
      RAISE EXCEPTION 'Phiếu % là phiếu xuất kho của biên bản bảo trì — huỷ tại biên bản (Hủy biên bản / Hủy sau khi hoàn tất), không huỷ ở Kho.',
        v_doc.document_code USING ERRCODE = '42501';
    END IF;

    IF COALESCE(v_doc.document_code, '') LIKE 'X-HO-%' THEN
      RAISE EXCEPTION 'Phiếu % là phiếu xuất hóa chất tự động của hồ Mủ nước — sửa hoặc xoá tại Hồ hỗn hợp, không huỷ trực tiếp ở Kho.',
        v_doc.document_code USING ERRCODE = '42501';
    END IF;

    IF NOT (
      public.current_profile_is_admin()
      OR public.current_profile_has_permission('inventory.cancel')
    ) THEN
      RAISE EXCEPTION 'Bạn không có quyền huỷ phiếu kho (cần quyền inventory.cancel).' USING ERRCODE = '42501';
    END IF;
  END IF;

  PERFORM public.inventory_assert_cancel_keeps_stock(p_factory_id, p_document_id);
  PERFORM public.inventory_cancel_document_core(p_factory_id, p_document_id, p_cancelled_by, p_cancel_reason);
END;
$$;

REVOKE ALL ON FUNCTION public.inventory_cancel_document(UUID, UUID, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.inventory_cancel_document(UUID, UUID, UUID, TEXT) TO authenticated, service_role;

-- ─────────────────────────── 6. RPC xuất / huỷ hóa chất hồ (chỉ service_role) ───────────────────────────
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
BEGIN
  SELECT * INTO v_tank FROM latex_tanks WHERE id = p_tank_id AND factory_id = p_factory_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy hồ để ghi nhận hóa chất.'; END IF;

  -- 1) Nếu hồ đã có phiếu xuất X-HO đang ghi sổ ⇒ huỷ trước trong CÙNG transaction (hoàn tồn KDD)
  v_old_doc_id := v_tank.chem_issue_doc_id;
  IF v_old_doc_id IS NOT NULL THEN
    SELECT status INTO v_old_status FROM inventory_documents WHERE id = v_old_doc_id AND factory_id = p_factory_id;
    IF v_old_status = 'posted' THEN
      PERFORM public.inventory_cancel_document_core(
        p_factory_id, v_old_doc_id, p_actor_id, 'Cập nhật hóa chất hồ ' || v_tank.ma_ho
      );
    END IF;
  END IF;

  -- 2) Thay bảng latex_tank_chemicals của hồ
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

  -- Không có hóa chất > 0 ⇒ bỏ liên kết phiếu xuất
  IF v_pos_count = 0 THEN
    UPDATE latex_tanks SET chem_issue_doc_id = NULL, updated_at = now() WHERE id = p_tank_id;
    RETURN NULL;
  END IF;

  -- 3) Kiểm tra kho tổ đánh đông (KDD)
  SELECT chem_warehouse_id INTO v_wh_id FROM latex_chemical_config WHERE factory_id = p_factory_id;
  IF v_wh_id IS NULL THEN
    RAISE EXCEPTION 'Chưa chọn kho tổ đánh đông (KDD) trong Cài đặt → Dây chuyền Mủ nước → Hóa chất tổ đánh đông.';
  END IF;
  SELECT id, code, name INTO v_wh FROM inventory_warehouses WHERE id = v_wh_id AND factory_id = p_factory_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Kho tổ đánh đông đã cấu hình không tồn tại.';
  END IF;

  -- 4) Kiểm tra đủ tồn tại KDD cho từng mã vật tư (cộng dồn nếu nhiều khe dùng cùng mã)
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

  -- 5) Tạo hoặc reset phiếu xuất kho X-HO-<mã hồ>-<ddmmyy>
  v_doc_code := 'X-HO-' || v_tank.ma_ho || '-' || to_char(v_tank.ngay_danh_dong, 'DDMMYY');
  SELECT id INTO v_doc_id FROM inventory_documents WHERE factory_id = p_factory_id AND document_code = v_doc_code LIMIT 1;

  IF v_doc_id IS NOT NULL THEN
    -- Nếu phiếu cùng mã vẫn đang posted (trường hợp hiếm) ⇒ huỷ trước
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

  -- 6) Thêm dòng phiếu xuất và ghi sổ
  FOR v_req IN
    SELECT tc.*, i.code AS item_code, i.name AS item_name, i.unit AS item_unit, i.specification AS item_spec
    FROM latex_tank_chemicals tc
    JOIN inventory_items i ON i.id = tc.item_id
    WHERE tc.tank_id = p_tank_id
    ORDER BY tc.sort_order
  LOOP
    SELECT label INTO v_slot_label FROM latex_chemical_slots WHERE factory_id = p_factory_id AND slot_code = v_req.slot_code LIMIT 1;
    INSERT INTO inventory_document_lines (
      document_id, factory_id, item_id, item_code, item_name, unit, specification,
      quantity, lot_no, expiry_date, location_code, line_notes, image_urls
    ) VALUES (
      v_doc_id, p_factory_id, v_req.item_id, v_req.item_code, v_req.item_name, v_req.item_unit, v_req.item_spec,
      v_req.su_dung_kg, v_req.lo_hc, NULL, v_wh.code,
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

CREATE OR REPLACE FUNCTION public.latex_tank_cancel_chemicals(
  p_factory_id UUID,
  p_tank_id    UUID,
  p_actor_id   UUID,
  p_reason     TEXT DEFAULT 'Xoá hồ hỗn hợp'
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_doc_id UUID;
  v_status TEXT;
BEGIN
  SELECT chem_issue_doc_id INTO v_doc_id FROM latex_tanks WHERE id = p_tank_id AND factory_id = p_factory_id FOR UPDATE;
  IF v_doc_id IS NULL THEN RETURN; END IF;
  SELECT status INTO v_status FROM inventory_documents WHERE id = v_doc_id AND factory_id = p_factory_id;
  IF v_status = 'posted' THEN
    PERFORM public.inventory_cancel_document_core(p_factory_id, v_doc_id, p_actor_id, COALESCE(NULLIF(btrim(p_reason), ''), 'Xoá hồ hỗn hợp'));
  END IF;
  UPDATE latex_tanks SET chem_issue_doc_id = NULL, updated_at = now() WHERE id = p_tank_id;
END;
$$;

REVOKE ALL ON FUNCTION latex_trip_nh3_cap_10_kg(UUID, TEXT, NUMERIC) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION latex_trip_nh3_cap_10_kg(UUID, TEXT, NUMERIC) TO authenticated, service_role;
REVOKE ALL ON FUNCTION latex_tank_save(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION latex_tank_save(JSONB) TO authenticated;
REVOKE ALL ON FUNCTION public.latex_tank_issue_chemicals(UUID, UUID, UUID, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.latex_tank_issue_chemicals(UUID, UUID, UUID, TEXT, JSONB) TO service_role;
REVOKE ALL ON FUNCTION public.latex_tank_cancel_chemicals(UUID, UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.latex_tank_cancel_chemicals(UUID, UUID, UUID, TEXT) TO service_role;
