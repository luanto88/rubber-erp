-- 2026-12-10 — Dây chuyền Mủ nước Đợt 2A:
-- 1) Ngưỡng kiểm hồ theo phiên bản ngày áp dụng (latex_threshold_versions + latex_ph_dau_rows), thay latex_line_settings (LEGACY)
-- 2) Cập nhật latex_tank_save đọc drc_lech_max theo phiên bản hiệu lực tại ngay_danh_dong
-- 3) Bảng LP152 tham khảo theo CV50/CV60 × NT/TM (latex_lp152_reference, seed số liệu ảnh 50NT/60NT/60TM cho phuochoa_kt)
-- 4) Nâng cấp latex_lp152_suggest: lịch sử đúng Mooney → tham khảo đúng Mooney → hồi quy tuyến tính (giữ điểm 0, ≥ 3 điểm) → Mooney gần nhất; GC dùng bảng NT.
-- Chạy tay trên Supabase SQL Editor SAU 20261252, TRƯỚC deploy. Idempotent.
-- Mọi CREATE OR REPLACE latex_tank_save về sau PHẢI chép từ file này (20261255).

-- ─────────────────────────── 1. Ngưỡng kiểm hồ theo thời gian + pH đầu ───────────────────────────
CREATE TABLE IF NOT EXISTS latex_threshold_versions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  factory_id      UUID NOT NULL REFERENCES factories(id),
  ap_dung_tu      DATE NOT NULL,
  ghi_chu         TEXT NULL,
  drc_lech_max    NUMERIC(5,2) NOT NULL DEFAULT 0.50 CHECK (drc_lech_max >= 0),
  he_so_lit_kg    NUMERIC(6,4) NOT NULL DEFAULT 0.8820 CHECK (he_so_lit_kg > 0),
  qk_lech_pct     NUMERIC(5,2) NOT NULL DEFAULT 5 CHECK (qk_lech_pct >= 0),
  lp152_dung_sai  NUMERIC(6,2) NOT NULL DEFAULT 2 CHECK (lp152_dung_sai >= 0),
  created_by      UUID NULL REFERENCES auth.users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (factory_id, ap_dung_tu)
);

CREATE TABLE IF NOT EXISTS latex_ph_dau_rows (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id      UUID NOT NULL REFERENCES latex_threshold_versions(id) ON DELETE CASCADE,
  factory_id      UUID NOT NULL REFERENCES factories(id),
  csr_codes       TEXT[] NOT NULL DEFAULT '{}',
  ph_min          NUMERIC(4,2) NOT NULL CHECK (ph_min > 0 AND ph_min <= 14),
  ph_sau_has_min  NUMERIC(4,2) NULL CHECK (ph_sau_has_min IS NULL OR (ph_sau_has_min > 0 AND ph_sau_has_min <= 14)),
  cho_bo_sung_nh3 BOOLEAN NOT NULL DEFAULT true,
  sort_order      INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_latex_ph_dau_rows_version ON latex_ph_dau_rows (version_id, sort_order);

COMMENT ON TABLE latex_line_settings IS 'LEGACY (Đợt 2A): đã chuyển sang latex_threshold_versions + latex_ph_dau_rows.';

ALTER TABLE latex_threshold_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE latex_ph_dau_rows ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['latex_threshold_versions', 'latex_ph_dau_rows'] LOOP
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

-- Seed 1 phiên bản từ latex_line_settings hiện có (áp dụng 2023-01-01) + pH đầu mặc định:
-- L, 3L: pH đầu >= 7.0 (không bổ sung NH3) | 5S: pH đầu >= 7.0 (có thể bổ sung NH3) | CV50, CV60: pH đầu >= 7.5, pH sau HAS >= 7.2 (có thể bổ sung NH3)
DO $$
DECLARE
  f RECORD;
  s RECORD;
  v UUID;
BEGIN
  FOR f IN SELECT id FROM factories LOOP
    IF EXISTS (SELECT 1 FROM latex_threshold_versions WHERE factory_id = f.id) THEN CONTINUE; END IF;
    SELECT drc_lech_max, he_so_lit_kg, qk_lech_pct, lp152_dung_sai
      INTO s
      FROM latex_line_settings
      WHERE factory_id = f.id;
    INSERT INTO latex_threshold_versions (
      factory_id, ap_dung_tu, ghi_chu, drc_lech_max, he_so_lit_kg, qk_lech_pct, lp152_dung_sai
    ) VALUES (
      f.id, DATE '2023-01-01', 'Ngưỡng mặc định ban đầu',
      COALESCE(s.drc_lech_max, 0.50),
      COALESCE(s.he_so_lit_kg, 0.8820),
      COALESCE(s.qk_lech_pct, 5),
      COALESCE(s.lp152_dung_sai, 2)
    ) RETURNING id INTO v;

    INSERT INTO latex_ph_dau_rows (version_id, factory_id, csr_codes, ph_min, ph_sau_has_min, cho_bo_sung_nh3, sort_order) VALUES
      (v, f.id, ARRAY['L', '3L'], 7.00, NULL, false, 1),
      (v, f.id, ARRAY['5S'], 7.00, NULL, true, 2),
      (v, f.id, ARRAY['CV50', 'CV60'], 7.50, 7.20, true, 3);
  END LOOP;
END $$;

-- ─────────────────────────── 2. Cập nhật latex_tank_save (chép từ 20261252) ───────────────────────────
CREATE OR REPLACE FUNCTION latex_tank_save(p_payload JSONB)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_factory   UUID := public.current_profile_factory_id();
  v_uid       UUID := auth.uid();
  v_is_admin  BOOLEAN := public.current_profile_is_admin();
  v_tank_id   UUID := NULLIF(p_payload->>'id', '')::uuid;
  v_tank      latex_tanks%ROWTYPE;
  v_ngan_id   UUID;
  v_status    TEXT;
  v_ngay      DATE := (p_payload->>'ngay_danh_dong')::date;
  v_ma_ho     TEXT := upper(btrim(COALESCE(p_payload->>'vi_tri', '')));
  v_nguon     TEXT := btrim(COALESCE(p_payload->>'nguon_goc', ''));
  v_truck     JSONB;
  v_trough    JSONB;
  v_ref       TEXT;
  v_refs      TEXT[] := ARRAY[]::TEXT[];
  v_fresh     NUMERIC;
  v_kl        NUMERIC;
  v_drc_nm    NUMERIC;
  v_drc_qc    NUMERIC;
  v_lech_max  NUMERIC;
  v_ma        TEXT;
  v_mas       TEXT[] := ARRAY[]::TEXT[];
  v_dup_ho    TEXT;
  v_idx       INTEGER := 0;
  v_tong_tuoi NUMERIC := 0;
  v_tong_kho  NUMERIC := 0;
BEGIN
  IF v_uid IS NULL OR v_factory IS NULL THEN RAISE EXCEPTION 'Phiên đăng nhập không hợp lệ.'; END IF;
  IF NOT latex_can_edit(v_tank_id IS NULL) THEN RAISE EXCEPTION 'Bạn không có quyền lưu hồ.'; END IF;
  IF v_ngay IS NULL THEN RAISE EXCEPTION 'Thiếu ngày đánh đông.'; END IF;
  IF v_ma_ho = '' OR char_length(v_ma_ho) > 10 THEN RAISE EXCEPTION 'Vị trí hồ 1–10 ký tự (vd H11).'; END IF;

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

  -- Xe: nguồn gốc + chuyến còn trong Điều xe + lệch DRC NM / QLCL. KL tươi do hồ là nguồn (không giới hạn theo Điều xe).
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
    v_tong_tuoi := v_tong_tuoi + v_kl;
    v_tong_kho := v_tong_kho + ROUND(v_kl * COALESCE(v_drc_nm, 0) / 100, 2);
  END LOOP;

  -- Số mương thực tế: bắt buộc với mương thường, không trùng trong hồ và giữa các hồ cùng ngày đánh đông (Bọt bỏ qua)
  FOR v_trough IN SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'troughs', '[]'::jsonb)) LOOP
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
    ph_dau = NULLIF(p_payload->>'ph_dau', '')::numeric,
    ph_co_has = NULLIF(p_payload->>'ph_co_has', '')::numeric,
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
      drc_nha_may_pct, drc_qlcl_pct, sort_order)
    VALUES (v_factory, v_tank_id, btrim(v_truck->>'trip_ref'), NULLIF(v_truck->>'ngay', '')::date,
            NULLIF(v_truck->>'so_xe', ''), NULLIF(v_truck->>'chuyen', '')::int, btrim(COALESCE(v_truck->>'nguon_goc', '')),
            (v_truck->>'khoi_luong_kg')::numeric, NULLIF(v_truck->>'drc_nha_may_pct', '')::numeric,
            NULLIF(v_truck->>'drc_qlcl_pct', '')::numeric, v_idx);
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

-- ─────────────────────────── 3. Bảng LP152 tham khảo (bí mật) ───────────────────────────
CREATE TABLE IF NOT EXISTS latex_lp152_reference (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  factory_id      UUID NOT NULL REFERENCES factories(id),
  csr             TEXT NOT NULL CHECK (csr IN ('CV50', 'CV60')),
  nguon           TEXT NOT NULL CHECK (nguon IN ('NT', 'TM')),
  mooney          NUMERIC(6,2) NOT NULL CHECK (mooney > 0),
  lp152_g_per_tan NUMERIC(10,3) NOT NULL CHECK (lp152_g_per_tan >= 0),
  ghi_chu         TEXT NULL,
  updated_by      UUID NULL REFERENCES auth.users(id),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (factory_id, csr, nguon, mooney)
);
CREATE INDEX IF NOT EXISTS idx_latex_lp152_ref_lookup ON latex_lp152_reference (factory_id, csr, nguon, mooney);

ALTER TABLE latex_lp152_reference ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS latex_lp152_reference_select ON latex_lp152_reference;
CREATE POLICY latex_lp152_reference_select ON latex_lp152_reference FOR SELECT TO authenticated
  USING (factory_id = public.current_profile_factory_id() AND public.latex_can_lp152());

DROP POLICY IF EXISTS latex_lp152_reference_insert ON latex_lp152_reference;
CREATE POLICY latex_lp152_reference_insert ON latex_lp152_reference FOR INSERT TO authenticated
  WITH CHECK (factory_id = public.current_profile_factory_id() AND public.latex_can_lp152());

DROP POLICY IF EXISTS latex_lp152_reference_update ON latex_lp152_reference;
CREATE POLICY latex_lp152_reference_update ON latex_lp152_reference FOR UPDATE TO authenticated
  USING (factory_id = public.current_profile_factory_id() AND public.latex_can_lp152())
  WITH CHECK (factory_id = public.current_profile_factory_id() AND public.latex_can_lp152());

DROP POLICY IF EXISTS latex_lp152_reference_delete ON latex_lp152_reference;
CREATE POLICY latex_lp152_reference_delete ON latex_lp152_reference FOR DELETE TO authenticated
  USING (factory_id = public.current_profile_factory_id() AND public.latex_can_lp152());

-- Seed số liệu từ ảnh 50NT.png (2 dòng), 60NT.png (24 dòng), 60TM.png (15 dòng) cho phuochoa_kt (50TM để trống)
DO $$
DECLARE
  v_fid UUID;
BEGIN
  SELECT id INTO v_fid FROM factories WHERE code = 'phuochoa_kt' LIMIT 1;
  IF v_fid IS NULL THEN RETURN; END IF;

  INSERT INTO latex_lp152_reference (factory_id, csr, nguon, mooney, lp152_g_per_tan, ghi_chu) VALUES
    -- 50NT (2 dòng)
    (v_fid, 'CV50', 'NT', 61.5, 165.0, 'Seed bảng chuẩn 50NT'),
    (v_fid, 'CV50', 'NT', 60.5, 151.0, 'Seed bảng chuẩn 50NT'),
    -- 60NT (24 dòng, giữ cả điểm 0.0 tại 60 / 60.5 / 61)
    (v_fid, 'CV60', 'NT', 60.0, 0.0,   'Seed bảng chuẩn 60NT'),
    (v_fid, 'CV60', 'NT', 60.5, 0.0,   'Seed bảng chuẩn 60NT'),
    (v_fid, 'CV60', 'NT', 61.0, 0.0,   'Seed bảng chuẩn 60NT'),
    (v_fid, 'CV60', 'NT', 61.5, 40.0,  'Seed bảng chuẩn 60NT'),
    (v_fid, 'CV60', 'NT', 62.0, 67.5,  'Seed bảng chuẩn 60NT'),
    (v_fid, 'CV60', 'NT', 62.5, 68.8,  'Seed bảng chuẩn 60NT'),
    (v_fid, 'CV60', 'NT', 63.0, 77.0,  'Seed bảng chuẩn 60NT'),
    (v_fid, 'CV60', 'NT', 63.5, 85.0,  'Seed bảng chuẩn 60NT'),
    (v_fid, 'CV60', 'NT', 64.0, 87.2,  'Seed bảng chuẩn 60NT'),
    (v_fid, 'CV60', 'NT', 64.5, 94.3,  'Seed bảng chuẩn 60NT'),
    (v_fid, 'CV60', 'NT', 65.0, 100.0, 'Seed bảng chuẩn 60NT'),
    (v_fid, 'CV60', 'NT', 65.5, 100.0, 'Seed bảng chuẩn 60NT'),
    (v_fid, 'CV60', 'NT', 66.0, 110.8, 'Seed bảng chuẩn 60NT'),
    (v_fid, 'CV60', 'NT', 66.5, 113.8, 'Seed bảng chuẩn 60NT'),
    (v_fid, 'CV60', 'NT', 67.0, 120.0, 'Seed bảng chuẩn 60NT'),
    (v_fid, 'CV60', 'NT', 67.5, 130.0, 'Seed bảng chuẩn 60NT'),
    (v_fid, 'CV60', 'NT', 68.0, 133.0, 'Seed bảng chuẩn 60NT'),
    (v_fid, 'CV60', 'NT', 68.5, 145.3, 'Seed bảng chuẩn 60NT'),
    (v_fid, 'CV60', 'NT', 69.0, 140.0, 'Seed bảng chuẩn 60NT'),
    (v_fid, 'CV60', 'NT', 69.5, 151.3, 'Seed bảng chuẩn 60NT'),
    (v_fid, 'CV60', 'NT', 70.0, 153.0, 'Seed bảng chuẩn 60NT'),
    (v_fid, 'CV60', 'NT', 71.0, 167.5, 'Seed bảng chuẩn 60NT'),
    (v_fid, 'CV60', 'NT', 71.5, 180.0, 'Seed bảng chuẩn 60NT'),
    (v_fid, 'CV60', 'NT', 72.0, 175.0, 'Seed bảng chuẩn 60NT'),
    -- 60TM (15 dòng)
    (v_fid, 'CV60', 'TM', 64.5, 85.0,  'Seed bảng chuẩn 60TM'),
    (v_fid, 'CV60', 'TM', 68.0, 121.0, 'Seed bảng chuẩn 60TM'),
    (v_fid, 'CV60', 'TM', 68.5, 125.0, 'Seed bảng chuẩn 60TM'),
    (v_fid, 'CV60', 'TM', 69.0, 131.7, 'Seed bảng chuẩn 60TM'),
    (v_fid, 'CV60', 'TM', 69.5, 135.3, 'Seed bảng chuẩn 60TM'),
    (v_fid, 'CV60', 'TM', 70.0, 138.9, 'Seed bảng chuẩn 60TM'),
    (v_fid, 'CV60', 'TM', 70.5, 139.9, 'Seed bảng chuẩn 60TM'),
    (v_fid, 'CV60', 'TM', 71.0, 143.3, 'Seed bảng chuẩn 60TM'),
    (v_fid, 'CV60', 'TM', 71.5, 144.0, 'Seed bảng chuẩn 60TM'),
    (v_fid, 'CV60', 'TM', 72.0, 145.0, 'Seed bảng chuẩn 60TM'),
    (v_fid, 'CV60', 'TM', 72.5, 152.6, 'Seed bảng chuẩn 60TM'),
    (v_fid, 'CV60', 'TM', 73.0, 156.0, 'Seed bảng chuẩn 60TM'),
    (v_fid, 'CV60', 'TM', 73.5, 159.3, 'Seed bảng chuẩn 60TM'),
    (v_fid, 'CV60', 'TM', 74.0, 155.0, 'Seed bảng chuẩn 60TM'),
    (v_fid, 'CV60', 'TM', 74.5, 162.0, 'Seed bảng chuẩn 60TM')
  ON CONFLICT (factory_id, csr, nguon, mooney) DO NOTHING;
END $$;

-- ─────────────────────────── 4. Nâng cấp latex_lp152_suggest ───────────────────────────
CREATE OR REPLACE FUNCTION latex_lp152_csr_code(p_csr TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN COALESCE(p_csr, '') ~* 'CV\s*50' THEN 'CV50'
    WHEN COALESCE(p_csr, '') ~* 'CV\s*60' THEN 'CV60'
    ELSE NULL
  END
$$;

-- Nguồn cho bảng LP152: TM* => 'TM'; NT và GC (gia công) => 'NT'
CREATE OR REPLACE FUNCTION latex_lp152_nguon_code(p_nguon TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN upper(btrim(COALESCE(p_nguon, ''))) LIKE 'TM%' THEN 'TM'
    ELSE 'NT'
  END
$$;

DROP FUNCTION IF EXISTS latex_lp152_suggest(NUMERIC, UUID);

CREATE OR REPLACE FUNCTION latex_lp152_suggest(
  p_csr TEXT,
  p_nguon TEXT,
  p_mooney NUMERIC,
  p_exclude_tank UUID DEFAULT NULL
)
RETURNS TABLE (
  lp152_g_per_tan NUMERIC,
  mooney          NUMERIC,
  ma_ho           TEXT,
  ngay_danh_dong  DATE,
  nguon_goi_y     TEXT,
  r2              NUMERIC
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_fid   UUID := public.current_profile_factory_id();
  v_csr   TEXT := public.latex_lp152_csr_code(p_csr);
  v_nguon TEXT := public.latex_lp152_nguon_code(p_nguon);
  v_cnt   INTEGER;
  v_slope DOUBLE PRECISION;
  v_inter DOUBLE PRECISION;
  v_r2    DOUBLE PRECISION;
BEGIN
  IF v_fid IS NULL OR NOT public.latex_can_lp152() OR v_csr IS NULL OR p_mooney IS NULL THEN
    RETURN;
  END IF;

  -- 1) Lịch sử thực tế: cùng CSR + nguồn + đúng Mooney
  RETURN QUERY
  SELECT l.lp152_g_per_tan, l.mooney, t.ma_ho, t.ngay_danh_dong, 'lich_su'::TEXT, NULL::NUMERIC
  FROM latex_tank_lp152 l
  JOIN latex_tanks t ON t.id = l.tank_id
  WHERE l.factory_id = v_fid
    AND l.tank_id IS DISTINCT FROM p_exclude_tank
    AND l.mooney = p_mooney
    AND public.latex_lp152_csr_code(t.csr_du_kien) = v_csr
    AND public.latex_lp152_nguon_code(t.nguon_goc) = v_nguon
  ORDER BY t.ngay_danh_dong DESC, l.updated_at DESC
  LIMIT 1;
  IF FOUND THEN RETURN; END IF;

  -- 2) Bảng tham khảo: cùng CSR + nguồn + đúng Mooney
  RETURN QUERY
  SELECT r.lp152_g_per_tan, r.mooney, ('Bảng chuẩn ' || r.csr || ' ' || r.nguon)::TEXT, NULL::DATE, 'tham_khao'::TEXT, NULL::NUMERIC
  FROM latex_lp152_reference r
  WHERE r.factory_id = v_fid
    AND r.csr = v_csr
    AND r.nguon = v_nguon
    AND r.mooney = p_mooney
  LIMIT 1;
  IF FOUND THEN RETURN; END IF;

  -- 3) Hồi quy tuyến tính trên (lịch sử ∪ tham khảo), giữ nguyên điểm 0, yêu cầu >= 3 điểm có biến thiên Mooney
  WITH pts AS (
    SELECT l.mooney::DOUBLE PRECISION AS x, l.lp152_g_per_tan::DOUBLE PRECISION AS y
    FROM latex_tank_lp152 l
    JOIN latex_tanks t ON t.id = l.tank_id
    WHERE l.factory_id = v_fid
      AND l.tank_id IS DISTINCT FROM p_exclude_tank
      AND l.mooney IS NOT NULL
      AND public.latex_lp152_csr_code(t.csr_du_kien) = v_csr
      AND public.latex_lp152_nguon_code(t.nguon_goc) = v_nguon
    UNION ALL
    SELECT r.mooney::DOUBLE PRECISION AS x, r.lp152_g_per_tan::DOUBLE PRECISION AS y
    FROM latex_lp152_reference r
    WHERE r.factory_id = v_fid
      AND r.csr = v_csr
      AND r.nguon = v_nguon
  )
  SELECT COUNT(*)::INTEGER, regr_slope(y, x), regr_intercept(y, x), regr_r2(y, x)
  INTO v_cnt, v_slope, v_inter, v_r2
  FROM pts;

  IF v_cnt >= 3 AND v_slope IS NOT NULL AND v_inter IS NOT NULL THEN
    RETURN QUERY
    SELECT GREATEST(0::NUMERIC, ROUND((v_inter + v_slope * p_mooney::DOUBLE PRECISION)::NUMERIC, 1)),
           p_mooney,
           ('Hồi quy ' || v_csr || ' ' || v_nguon || ' (' || v_cnt || ' điểm)')::TEXT,
           NULL::DATE,
           'hoi_quy'::TEXT,
           CASE WHEN v_r2 IS NOT NULL THEN ROUND(v_r2::NUMERIC, 4) ELSE NULL::NUMERIC END;
    RETURN;
  END IF;

  -- 4) Fallback: Mooney gần nhất trong (lịch sử ∪ tham khảo) cùng CSR + nguồn
  RETURN QUERY
  WITH all_rows AS (
    SELECT l.lp152_g_per_tan, l.mooney, t.ma_ho, t.ngay_danh_dong, 1 AS prio, l.updated_at AS ts
    FROM latex_tank_lp152 l
    JOIN latex_tanks t ON t.id = l.tank_id
    WHERE l.factory_id = v_fid
      AND l.tank_id IS DISTINCT FROM p_exclude_tank
      AND l.mooney IS NOT NULL
      AND public.latex_lp152_csr_code(t.csr_du_kien) = v_csr
      AND public.latex_lp152_nguon_code(t.nguon_goc) = v_nguon
    UNION ALL
    SELECT r.lp152_g_per_tan, r.mooney, ('Bảng chuẩn ' || r.csr || ' ' || r.nguon)::TEXT, NULL::DATE, 2 AS prio, r.updated_at AS ts
    FROM latex_lp152_reference r
    WHERE r.factory_id = v_fid
      AND r.csr = v_csr
      AND r.nguon = v_nguon
  )
  SELECT a.lp152_g_per_tan, a.mooney, a.ma_ho, a.ngay_danh_dong, 'gan_nhat'::TEXT, NULL::NUMERIC
  FROM all_rows a
  ORDER BY abs(a.mooney - p_mooney), a.prio ASC, a.ngay_danh_dong DESC NULLS LAST, a.ts DESC
  LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION latex_tank_save(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION latex_tank_save(JSONB) TO authenticated;
REVOKE ALL ON FUNCTION latex_lp152_suggest(TEXT, TEXT, NUMERIC, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION latex_lp152_suggest(TEXT, TEXT, NUMERIC, UUID) TO authenticated;
REVOKE ALL ON FUNCTION latex_lp152_csr_code(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION latex_lp152_csr_code(TEXT) TO authenticated;
REVOKE ALL ON FUNCTION latex_lp152_nguon_code(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION latex_lp152_nguon_code(TEXT) TO authenticated;
