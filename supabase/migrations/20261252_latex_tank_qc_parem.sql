-- 2026-12-09 — Dây chuyền Mủ nước Đợt 1b: QLCL nhập tại hồ + số mương thực tế + DRC hồ + C% acid formic
-- + Parem cấp 1 (có phiên bản) + LP152 bí mật (bảng + quyền riêng) + cài đặt ngưỡng.
-- Chạy tay trên Supabase SQL Editor SAU 20261251, TRƯỚC deploy. Idempotent.
-- Mọi CREATE OR REPLACE latex_tank_save về sau PHẢI chép từ file này.

-- ─────────────────────────── Cột mới ───────────────────────────
ALTER TABLE latex_tank_trucks ADD COLUMN IF NOT EXISTS drc_qlcl_pct NUMERIC(6,2) NULL;
DO $$ BEGIN
  ALTER TABLE latex_tank_trucks ADD CONSTRAINT latex_tank_trucks_drc_qlcl_chk
    CHECK (drc_qlcl_pct IS NULL OR (drc_qlcl_pct > 0 AND drc_qlcl_pct <= 100));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TABLE latex_tank_trucks ADD COLUMN IF NOT EXISTS quy_kho_qlcl_kg NUMERIC(14,2)
  GENERATED ALWAYS AS (ROUND(khoi_luong_kg * COALESCE(drc_qlcl_pct, 0) / 100, 2)) STORED;

ALTER TABLE latex_tank_troughs ADD COLUMN IF NOT EXISTS ma_muong TEXT NULL;  -- số mương thực tế (vd 7, 12, B1)
CREATE INDEX IF NOT EXISTS idx_latex_tank_troughs_ma ON latex_tank_troughs (factory_id, upper(btrim(ma_muong)));

ALTER TABLE latex_tanks ADD COLUMN IF NOT EXISTS drc_ho_pct NUMERIC(6,2) NULL;
ALTER TABLE latex_tanks ADD COLUMN IF NOT EXISTS c_formic_pct NUMERIC(6,3) NULL;   -- C% acid formic 85%

-- ─────────────────────────── Quyền LP152 (bí mật) ───────────────────────────
INSERT INTO permissions (code, module_name, action_name)
VALUES ('latex.lp152', 'latex', 'lp152')
ON CONFLICT (code) DO NOTHING;
INSERT INTO role_permissions (role, permission_code) VALUES ('admin', 'latex.lp152') ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION latex_can_lp152()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.current_profile_is_admin() OR public.current_profile_has_permission('latex.lp152')
$$;

-- ─────────────────────────── LP152: bảng riêng ───────────────────────────
CREATE TABLE IF NOT EXISTS latex_tank_lp152 (
  tank_id          UUID PRIMARY KEY REFERENCES latex_tanks(id) ON DELETE CASCADE,
  factory_id       UUID NOT NULL REFERENCES factories(id),
  mooney           NUMERIC(6,2) NULL,                    -- chụp Mooney test nhanh lúc nhập
  lp152_g_per_tan  NUMERIC(10,3) NOT NULL CHECK (lp152_g_per_tan >= 0),
  updated_by       UUID NULL REFERENCES auth.users(id),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_latex_tank_lp152_factory ON latex_tank_lp152 (factory_id, mooney);

-- Chép số cũ (nếu cột cũ còn) rồi bỏ cột khỏi latex_tanks
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'latex_tanks' AND column_name = 'lp152_g_per_tan') THEN
    EXECUTE $q$
      INSERT INTO latex_tank_lp152 (tank_id, factory_id, mooney, lp152_g_per_tan, updated_by, updated_at)
      SELECT id, factory_id, mooney_test_nhanh, lp152_g_per_tan, updated_by, updated_at
      FROM latex_tanks WHERE lp152_g_per_tan IS NOT NULL
      ON CONFLICT (tank_id) DO NOTHING
    $q$;
    EXECUTE 'ALTER TABLE latex_tanks DROP COLUMN lp152_g_per_tan';
  END IF;
END $$;

ALTER TABLE latex_tank_lp152 ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS latex_tank_lp152_select ON latex_tank_lp152;
CREATE POLICY latex_tank_lp152_select ON latex_tank_lp152 FOR SELECT TO authenticated
  USING (factory_id = public.current_profile_factory_id() AND public.latex_can_lp152());

-- ─────────────────────────── Cài đặt ngưỡng ───────────────────────────
CREATE TABLE IF NOT EXISTS latex_line_settings (
  factory_id      UUID PRIMARY KEY REFERENCES factories(id),
  drc_lech_max    NUMERIC(5,2) NOT NULL DEFAULT 0.50 CHECK (drc_lech_max >= 0),   -- |DRC NM − DRC QLCL| tối đa
  he_so_lit_kg    NUMERIC(6,4) NOT NULL DEFAULT 0.8820 CHECK (he_so_lit_kg > 0),  -- QK hồ = lít × DRC% × hệ số
  qk_lech_pct     NUMERIC(5,2) NOT NULL DEFAULT 5 CHECK (qk_lech_pct >= 0),       -- lệch Σ QK NM xe vs QK hồ
  lp152_dung_sai  NUMERIC(6,2) NOT NULL DEFAULT 2 CHECK (lp152_dung_sai >= 0),    -- g/tấn
  updated_by      UUID NULL REFERENCES auth.users(id),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Parem cấp 1 theo phiên bản (áp dụng từ ngày)
CREATE TABLE IF NOT EXISTS latex_parem_versions (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  factory_id         UUID NOT NULL REFERENCES factories(id),
  ap_dung_tu         DATE NOT NULL,
  ghi_chu            TEXT NULL,
  drc_muc_tieu_l     NUMERIC(5,2) NOT NULL DEFAULT 22,
  drc_muc_tieu_cv    NUMERIC(5,2) NOT NULL DEFAULT 23,
  drc_dung_sai       NUMERIC(5,2) NOT NULL DEFAULT 2,
  ph_dung_sai        NUMERIC(4,2) NOT NULL DEFAULT 0.2,
  tgtt_dung_sai_gio  NUMERIC(4,2) NOT NULL DEFAULT 1,
  formic_dung_sai    NUMERIC(5,3) NOT NULL DEFAULT 0.1,
  created_by         UUID NULL REFERENCES auth.users(id),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (factory_id, ap_dung_tu)
);
CREATE TABLE IF NOT EXISTS latex_parem_ph_rows (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id  UUID NOT NULL REFERENCES latex_parem_versions(id) ON DELETE CASCADE,
  factory_id  UUID NOT NULL REFERENCES factories(id),
  nhom        TEXT NOT NULL CHECK (nhom IN ('L', 'CV')),
  tgtt_tu     NUMERIC(5,2) NOT NULL,          -- giờ thành thục từ
  tgtt_den    NUMERIC(5,2) NULL,              -- NULL = trở lên
  ph_dd       NUMERIC(4,2) NOT NULL,          -- pH đánh đông dự kiến
  sort_order  INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS latex_parem_formic_rows (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id  UUID NOT NULL REFERENCES latex_parem_versions(id) ON DELETE CASCADE,
  factory_id  UUID NOT NULL REFERENCES factories(id),
  nhom        TEXT NOT NULL CHECK (nhom IN ('L', 'CV')),
  ph_tu       NUMERIC(4,2) NOT NULL,          -- pH hồ trước đánh đông từ
  ph_den      NUMERIC(4,2) NULL,              -- NULL = trở lên
  c_pct       NUMERIC(5,3) NOT NULL,          -- C% acid formic 85%
  sort_order  INTEGER NOT NULL DEFAULT 0
);

ALTER TABLE latex_line_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE latex_parem_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE latex_parem_ph_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE latex_parem_formic_rows ENABLE ROW LEVEL SECURITY;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['latex_line_settings', 'latex_parem_versions', 'latex_parem_ph_rows', 'latex_parem_formic_rows'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT TO authenticated USING (factory_id = public.current_profile_factory_id())', t || '_select', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_insert', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR INSERT TO authenticated WITH CHECK (factory_id = public.current_profile_factory_id() AND public.current_profile_has_permission(''settings.manage_config''))', t || '_insert', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_update', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR UPDATE TO authenticated USING (factory_id = public.current_profile_factory_id() AND public.current_profile_has_permission(''settings.manage_config'')) WITH CHECK (factory_id = public.current_profile_factory_id())', t || '_update', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_delete', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR DELETE TO authenticated USING (factory_id = public.current_profile_factory_id() AND public.current_profile_has_permission(''settings.manage_config''))', t || '_delete', t);
  END LOOP;
END $$;

-- Seed: cài đặt mặc định + Parem cấp 1 ban hành 15/06/2023 cho nhà máy đã có hồ / dùng Mủ nước
INSERT INTO latex_line_settings (factory_id)
SELECT id FROM factories ON CONFLICT (factory_id) DO NOTHING;

DO $$
DECLARE f RECORD; v UUID;
BEGIN
  FOR f IN SELECT id FROM factories LOOP
    IF EXISTS (SELECT 1 FROM latex_parem_versions WHERE factory_id = f.id) THEN CONTINUE; END IF;
    INSERT INTO latex_parem_versions (factory_id, ap_dung_tu, ghi_chu)
    VALUES (f.id, DATE '2023-06-15', 'Parem cấp 1 (ban hành 15/06/2023)') RETURNING id INTO v;
    INSERT INTO latex_parem_ph_rows (version_id, factory_id, nhom, tgtt_tu, tgtt_den, ph_dd, sort_order) VALUES
      (v, f.id, 'L', 4, 5, 4.90, 1), (v, f.id, 'L', 6, 8, 5.20, 2), (v, f.id, 'L', 9, 11, 5.30, 3),
      (v, f.id, 'L', 12, 14, 5.35, 4), (v, f.id, 'L', 15, 17, 5.40, 5), (v, f.id, 'L', 18, 20, 5.45, 6),
      (v, f.id, 'L', 21, 23, 5.50, 7), (v, f.id, 'L', 24, NULL, 5.55, 8),
      (v, f.id, 'CV', 4, 5, 4.70, 1), (v, f.id, 'CV', 6, 8, 4.90, 2), (v, f.id, 'CV', 9, 11, 5.10, 3),
      (v, f.id, 'CV', 12, 14, 5.20, 4), (v, f.id, 'CV', 15, 17, 5.30, 5), (v, f.id, 'CV', 18, 20, 5.40, 6),
      (v, f.id, 'CV', 21, 23, 5.45, 7), (v, f.id, 'CV', 24, NULL, 5.50, 8);
    INSERT INTO latex_parem_formic_rows (version_id, factory_id, nhom, ph_tu, ph_den, c_pct, sort_order) VALUES
      (v, f.id, 'CV', 6.5, 7.5, 0.70, 1), (v, f.id, 'CV', 7.5, 8.5, 0.80, 2),
      (v, f.id, 'CV', 8.5, 9.0, 0.90, 3), (v, f.id, 'CV', 9.0, NULL, 1.00, 4),
      (v, f.id, 'L', 6.5, 7.5, 0.70, 1), (v, f.id, 'L', 7.5, 8.5, 0.80, 2),
      (v, f.id, 'L', 8.5, 9.0, 0.90, 3), (v, f.id, 'L', 9.0, NULL, 0.90, 4);
  END LOOP;
END $$;

-- ─────────────────────────── Lưu hồ (chép 20261251 + Đợt 1b) ───────────────────────────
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

  SELECT drc_lech_max INTO v_lech_max FROM latex_line_settings WHERE factory_id = v_factory;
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

-- ─────────────────────────── LP152: lưu + gợi ý ───────────────────────────
CREATE OR REPLACE FUNCTION latex_tank_lp152_save(p_tank_id UUID, p_lp152 NUMERIC)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_factory UUID := public.current_profile_factory_id();
  v_tank    latex_tanks%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR v_factory IS NULL THEN RAISE EXCEPTION 'Phiên đăng nhập không hợp lệ.'; END IF;
  IF NOT latex_can_lp152() THEN RAISE EXCEPTION 'Bạn không có quyền nhập LP152.'; END IF;
  SELECT * INTO v_tank FROM latex_tanks WHERE id = p_tank_id AND factory_id = v_factory;
  IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy hồ.'; END IF;
  IF p_lp152 IS NULL THEN
    DELETE FROM latex_tank_lp152 WHERE tank_id = p_tank_id;
    RETURN;
  END IF;
  IF p_lp152 < 0 THEN RAISE EXCEPTION 'LP152 không được âm.'; END IF;
  INSERT INTO latex_tank_lp152 (tank_id, factory_id, mooney, lp152_g_per_tan, updated_by, updated_at)
  VALUES (p_tank_id, v_factory, v_tank.mooney_test_nhanh, p_lp152, auth.uid(), now())
  ON CONFLICT (tank_id) DO UPDATE SET mooney = EXCLUDED.mooney, lp152_g_per_tan = EXCLUDED.lp152_g_per_tan,
    updated_by = EXCLUDED.updated_by, updated_at = now();
END;
$$;

-- Gợi ý liều LP152 theo Mooney: lần gần nhất cùng Mooney; không có ⇒ Mooney gần nhất (cùng khoảng cách ⇒ lần mới hơn).
CREATE OR REPLACE FUNCTION latex_lp152_suggest(p_mooney NUMERIC, p_exclude_tank UUID DEFAULT NULL)
RETURNS TABLE (lp152_g_per_tan NUMERIC, mooney NUMERIC, ma_ho TEXT, ngay_danh_dong DATE)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT l.lp152_g_per_tan, l.mooney, t.ma_ho, t.ngay_danh_dong
  FROM latex_tank_lp152 l
  JOIN latex_tanks t ON t.id = l.tank_id
  WHERE l.factory_id = public.current_profile_factory_id()
    AND latex_can_lp152()
    AND p_mooney IS NOT NULL AND l.mooney IS NOT NULL
    AND l.tank_id IS DISTINCT FROM p_exclude_tank
  ORDER BY abs(l.mooney - p_mooney), t.ngay_danh_dong DESC, l.updated_at DESC
  LIMIT 1
$$;

REVOKE ALL ON FUNCTION latex_tank_save(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION latex_tank_save(JSONB) TO authenticated;
REVOKE ALL ON FUNCTION latex_tank_lp152_save(UUID, NUMERIC) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION latex_tank_lp152_save(UUID, NUMERIC) TO authenticated;
REVOKE ALL ON FUNCTION latex_lp152_suggest(NUMERIC, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION latex_lp152_suggest(NUMERIC, UUID) TO authenticated;
REVOKE ALL ON FUNCTION latex_can_lp152() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION latex_can_lp152() TO authenticated;
