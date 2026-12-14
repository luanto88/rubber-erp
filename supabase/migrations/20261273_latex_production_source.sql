-- 20261273 — Sản lượng là gốc cho Mủ nước + định mức Meta (chạy SAU 20261272, TRƯỚC deploy)
-- 1. production_records.mn_tu_ho: true = số Mủ nước do hồ ghi (chưa có file / nhập tay). File / nhập tay ⇒ false (trigger).
-- 2. latex_threshold_versions.meta_kg_per_tan (mặc định 0,1 kg / tấn QK hồ).
-- 3. latex_trip_production_goc: tra Sản lượng GỐC của 1 chuyến Điều xe (Σ mọi đội, mn_tu_ho = false).
-- 4. latex_tank_save: chép 20261272 + chuyến có Sản lượng gốc ⇒ Σ KL chuyến qua MỌI hồ ≤ Sản lượng + 0,5 kg,
--    DRC QLCL = DRC Sản lượng (không tin client).
-- ⚠️ Mọi CREATE OR REPLACE latex_tank_save về sau PHẢI chép từ file này.
BEGIN;

-- ── 1. mn_tu_ho ──
ALTER TABLE production_records ADD COLUMN IF NOT EXISTS mn_tu_ho BOOLEAN NOT NULL DEFAULT false;
COMMENT ON COLUMN production_records.mn_tu_ho IS
  'true = số Mủ nước do hồ hỗn hợp ghi (chưa có file / nhập tay). Ghi Mủ nước từ trình duyệt (file / form) ⇒ tự về false.';
UPDATE production_records SET mn_tu_ho = true WHERE nguoi_upload = 'Hồ hỗn hợp' AND NOT mn_tu_ho;

-- Ghi Mủ nước KHÔNG phải từ máy chủ (service_role: đồng bộ từ hồ) ⇒ số gốc (mn_tu_ho = false).
CREATE OR REPLACE FUNCTION trg_production_records_mn_source() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_role TEXT := COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''),
                          (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'), '');
BEGIN
  IF v_role = 'service_role' THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.mn_tu_ho := false;
  ELSIF (NEW.mn_tuoi, NEW.mn_drc, NEW.mn_kho) IS DISTINCT FROM (OLD.mn_tuoi, OLD.mn_drc, OLD.mn_kho) THEN
    NEW.mn_tu_ho := false;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_production_records_mn_source ON production_records;
CREATE TRIGGER trg_production_records_mn_source BEFORE INSERT OR UPDATE ON production_records
  FOR EACH ROW EXECUTE FUNCTION trg_production_records_mn_source();

-- ── 2. Meta ──
ALTER TABLE latex_threshold_versions ADD COLUMN IF NOT EXISTS meta_kg_per_tan NUMERIC(8,3) NOT NULL DEFAULT 0.1;
COMMENT ON COLUMN latex_threshold_versions.meta_kg_per_tan IS 'Định mức Meta 10% (kg / tấn quy khô hồ), mọi chủng loại.';

-- ── 3. Sản lượng gốc của 1 chuyến ──
-- Xe chuẩn hoá như parseVehicleCode (bỏ số 0 đầu). DRC = bình quân theo KL tươi (dự phòng KL khô / KL tươi).
CREATE OR REPLACE FUNCTION latex_trip_production_goc(p_factory_id UUID, p_trip_ref TEXT)
RETURNS TABLE(tuoi NUMERIC, drc NUMERIC)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH trip AS (
    SELECT public.dispatch_entry_iso_date(e.ngay) AS ngay,
           upper(regexp_replace(btrim(COALESCE(r->>'so_xe', '')), '^0+(\d)', '\1')) AS xe,
           COALESCE(NULLIF(r->>'chuyen', '')::numeric::int, 1) AS chuyen
    FROM dispatch_entries e
    CROSS JOIN LATERAL jsonb_array_elements(COALESCE(e.rows, '[]'::jsonb)) r
    WHERE e.factory_id = p_factory_id
      AND e.id::text = split_part(p_trip_ref, '::', 1)
      AND COALESCE(NULLIF(r->>'row_id', ''), r->>'uid') = split_part(p_trip_ref, '::', 2)
    LIMIT 1
  ), rec AS (
    SELECT p.mn_tuoi, p.mn_drc, p.mn_kho
    FROM trip t
    JOIN production_records p
      ON p.factory_id = p_factory_id AND p.ngay = t.ngay AND p.chuyen = t.chuyen
     AND upper(regexp_replace(btrim(COALESCE(p.so_xe, '')), '^0+(\d)', '\1')) = t.xe
    WHERE COALESCE(p.mn_tuoi, 0) > 0 AND NOT p.mn_tu_ho
  )
  SELECT SUM(mn_tuoi),
         CASE
           WHEN SUM(mn_tuoi) FILTER (WHERE mn_drc > 0 AND mn_drc <= 100) > 0
             THEN ROUND(SUM(mn_tuoi * mn_drc) FILTER (WHERE mn_drc > 0 AND mn_drc <= 100)
                        / SUM(mn_tuoi) FILTER (WHERE mn_drc > 0 AND mn_drc <= 100), 2)
           WHEN SUM(mn_tuoi) > 0 AND SUM(mn_kho) > 0 THEN ROUND(SUM(mn_kho) / SUM(mn_tuoi) * 100, 2)
         END
  FROM rec
$$;
REVOKE ALL ON FUNCTION latex_trip_production_goc(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION latex_trip_production_goc(UUID, TEXT) TO authenticated, service_role;

-- ── 4. latex_tank_save (chép 20261272 + Sản lượng gốc) ──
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
  v_group      TEXT;
  v_chung_nhan TEXT := COALESCE(NULLIF(btrim(COALESCE(p_payload->>'chung_nhan', '')), ''), 'PEFC CS');
  v_ph_dau     NUMERIC := NULLIF(p_payload->>'ph_dau', '')::numeric;
  v_ph_has     NUMERIC := NULLIF(p_payload->>'ph_co_has', '')::numeric;
  v_ph_trough  NUMERIC;
  v_truck      JSONB;
  v_trough     JSONB;
  v_ref        TEXT;
  v_refs       TEXT[] := ARRAY[]::TEXT[];
  v_fresh      NUMERIC;
  v_kl         NUMERIC;
  v_tsc        NUMERIC;
  v_tsc_ho     NUMERIC := NULLIF(p_payload->>'tsc_ho_g', '')::numeric;
  v_drc_ho     NUMERIC := NULLIF(p_payload->>'drc_ho_pct', '')::numeric;
  v_he_xe      NUMERIC;
  v_drc_nm     NUMERIC;
  v_drc_qc     NUMERIC;
  v_nh3_use    NUMERIC;
  v_pool       RECORD;
  v_pool_cap   NUMERIC;
  v_pool_other NUMERIC;
  v_pool_bal   NUMERIC;
  v_lech_max   NUMERIC;
  v_ma         TEXT;
  v_mas        TEXT[] := ARRAY[]::TEXT[];
  v_dup_ho     TEXT;
  v_idx        INTEGER := 0;
  v_tong_tuoi  NUMERIC := 0;
  v_tong_kho   NUMERIC := 0;
  v_goc_tuoi   NUMERIC;
  v_goc_drc    NUMERIC;
  v_other_kg   NUMERIC;
BEGIN
  IF v_uid IS NULL OR v_factory IS NULL THEN RAISE EXCEPTION 'Phiên đăng nhập không hợp lệ.'; END IF;
  IF NOT latex_can_edit(v_tank_id IS NULL) THEN RAISE EXCEPTION 'Bạn không có quyền lưu hồ.'; END IF;
  IF v_ngay IS NULL THEN RAISE EXCEPTION 'Thiếu ngày đánh đông.'; END IF;
  IF v_ma_ho = '' OR char_length(v_ma_ho) > 10 THEN RAISE EXCEPTION 'Vị trí hồ 1–10 ký tự (vd H11).'; END IF;
  v_group := latex_nguon_group(v_nguon);

  IF v_ph_dau IS NOT NULL AND (v_ph_dau < 1 OR v_ph_dau > 14) THEN
    RAISE EXCEPTION 'pH đầu phải trong khoảng 1 – 14.';
  END IF;
  IF v_ph_has IS NOT NULL AND (v_ph_has < 1 OR v_ph_has > 14) THEN
    RAISE EXCEPTION 'pH có HAS phải trong khoảng 1 – 14.';
  END IF;
  IF v_ph_dau IS NOT NULL AND v_ph_has IS NOT NULL AND v_ph_has > v_ph_dau + 0.0001 THEN
    RAISE EXCEPTION 'pH có HAS không được cao hơn pH đầu.';
  END IF;

  -- TSC hồ ⇒ DRC hồ tự tính (không tin DRC client gửi)
  IF v_tsc_ho IS NOT NULL THEN
    IF v_tsc_ho <= 0 OR v_tsc_ho > 10 THEN RAISE EXCEPTION 'TSC hồ phải lớn hơn 0 và tối đa 10 g.'; END IF;
    v_drc_ho := ROUND(v_tsc_ho / 10 * 100 * latex_tsc_factor(v_factory, v_ngay, v_group, 'ho'), 2);
  END IF;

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
  v_he_xe := latex_tsc_factor(v_factory, v_ngay, v_group, 'xe');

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

  -- Xe: nguồn gốc + chuyến còn trong Điều xe + TSC ⇒ DRC NM + lệch DRC NM/QLCL
  FOR v_truck IN SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'trucks', '[]'::jsonb)) LOOP
    v_ref := btrim(COALESCE(v_truck->>'trip_ref', ''));
    IF v_ref = '' THEN RAISE EXCEPTION 'Xe chưa gắn chuyến Điều xe.'; END IF;
    IF v_ref = ANY(v_refs) THEN RAISE EXCEPTION 'Một chuyến chỉ được thêm 1 lần trong hồ.'; END IF;
    v_refs := v_refs || v_ref;
    v_kl := NULLIF(v_truck->>'khoi_luong_kg', '')::numeric;
    IF v_kl IS NULL OR v_kl <= 0 THEN RAISE EXCEPTION 'KL tươi của xe % phải lớn hơn 0.', COALESCE(v_truck->>'so_xe', ''); END IF;
    IF latex_nguon_group(v_truck->>'nguon_goc') <> v_group THEN
      RAISE EXCEPTION 'Xe % khác nguồn gốc với hồ.', COALESCE(v_truck->>'so_xe', '');
    END IF;
    v_fresh := latex_trip_fresh_kg(v_factory, v_ref);
    IF v_fresh IS NULL THEN RAISE EXCEPTION 'Chuyến của xe % không còn trong Điều xe.', COALESCE(v_truck->>'so_xe', ''); END IF;
    v_tsc := NULLIF(v_truck->>'tsc_nm_g', '')::numeric;
    IF v_tsc IS NOT NULL THEN
      IF v_tsc <= 0 OR v_tsc > 10 THEN
        RAISE EXCEPTION 'Xe %: TSC phải lớn hơn 0 và tối đa 10 g.', COALESCE(v_truck->>'so_xe', '');
      END IF;
      v_drc_nm := ROUND(v_tsc / 10 * 100 * v_he_xe, 2);
    ELSE
      v_drc_nm := NULLIF(v_truck->>'drc_nha_may_pct', '')::numeric;
    END IF;
    v_drc_qc := NULLIF(v_truck->>'drc_qlcl_pct', '')::numeric;
    -- Sản lượng là gốc: chuyến có Sản lượng gốc ⇒ Σ KL mọi hồ ≤ Sản lượng, DRC QLCL = DRC Sản lượng
    SELECT g.tuoi, g.drc INTO v_goc_tuoi, v_goc_drc FROM latex_trip_production_goc(v_factory, v_ref) g;
    IF COALESCE(v_goc_tuoi, 0) > 0 THEN
      SELECT COALESCE(SUM(tr.khoi_luong_kg), 0) INTO v_other_kg
      FROM latex_tank_trucks tr
      WHERE tr.factory_id = v_factory AND tr.trip_ref = v_ref AND tr.tank_id IS DISTINCT FROM v_tank_id;
      IF v_other_kg + v_kl > v_goc_tuoi + 0.5 THEN
        RAISE EXCEPTION 'Xe % c%: KL % kg vượt Sản lượng — còn % kg (Sản lượng % kg, đã đổ hồ khác % kg).',
          COALESCE(v_truck->>'so_xe', ''), COALESCE(v_truck->>'chuyen', ''), ROUND(v_kl, 2),
          ROUND(GREATEST(0, v_goc_tuoi - v_other_kg), 2), ROUND(v_goc_tuoi, 2), ROUND(v_other_kg, 2);
      END IF;
      IF v_goc_drc IS NOT NULL THEN v_drc_qc := v_goc_drc; END IF;
    END IF;
    IF v_drc_nm IS NOT NULL AND v_drc_qc IS NOT NULL AND abs(v_drc_nm - v_drc_qc) > v_lech_max + 0.0001 THEN
      RAISE EXCEPTION 'Xe % c%: DRC NM % và DRC QLCL % lệch quá % — kiểm tra lại trước khi lưu.',
        COALESCE(v_truck->>'so_xe', ''), COALESCE(v_truck->>'chuyen', ''), v_drc_nm, v_drc_qc, v_lech_max;
    END IF;
    v_nh3_use := COALESCE(NULLIF(v_truck->>'nh3_cap_xe_kg', '')::numeric, 0);
    IF v_nh3_use < 0 THEN
      RAISE EXCEPTION 'Xe % c%: NH3 sử dụng không được âm.', COALESCE(v_truck->>'so_xe', ''), COALESCE(v_truck->>'chuyen', '');
    END IF;
    v_tong_tuoi := v_tong_tuoi + v_kl;
    v_tong_kho := v_tong_kho + ROUND(v_kl * COALESCE(v_drc_nm, 0) / 100, 2);
  END LOOP;

  -- NH3: theo "bể" của xe trong ngày = Σ cấp (quy 10%) ngày đó + dư mang sang; Σ dùng mọi hồ ≤ bể.
  FOR v_pool IN
    SELECT upper(btrim(COALESCE(x->>'so_xe', ''))) AS xe,
           COALESCE(NULLIF(x->>'ngay', '')::date, v_ngay) AS ng,
           SUM(COALESCE(NULLIF(x->>'nh3_cap_xe_kg', '')::numeric, 0)) AS dung
    FROM jsonb_array_elements(COALESCE(p_payload->'trucks', '[]'::jsonb)) x
    GROUP BY 1, 2
  LOOP
    IF v_pool.dung <= 0 OR v_pool.xe = '' THEN CONTINUE; END IF;
    v_pool_cap := latex_nh3_xe_cap10(v_factory, v_pool.xe, v_pool.ng, v_pool.ng);
    v_pool_bal := latex_nh3_xe_balance(v_factory, v_pool.xe, v_pool.ng);
    SELECT COALESCE(SUM(tr.nh3_cap_xe_kg), 0) INTO v_pool_other
    FROM latex_tank_trucks tr
    WHERE tr.factory_id = v_factory AND upper(btrim(tr.so_xe)) = v_pool.xe AND tr.ngay = v_pool.ng
      AND tr.tank_id IS DISTINCT FROM v_tank_id;
    IF v_pool_other + v_pool.dung > v_pool_cap + v_pool_bal + 0.001 THEN
      RAISE EXCEPTION 'Xe %: NH3 dùng (% kg quy 10%%) vượt lượng còn lại trên xe (% kg quy 10%% = cấp ngày % + dư mang sang %).',
        v_pool.xe, ROUND(v_pool.dung, 3), ROUND(GREATEST(0, v_pool_cap + v_pool_bal - v_pool_other), 3),
        ROUND(v_pool_cap, 3), ROUND(v_pool_bal, 3);
    END IF;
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

  IF v_ngan_id IS NULL THEN
    INSERT INTO ngans (factory_id, ma_ngan, ten_ngan, loai_nl, chung_nhan, ngay_bd, trang_thai, trips, tong_tuoi, tong_kho, ghi_chu, la_ho)
    VALUES (v_factory, v_ma_ho || ' · ' || to_char(v_ngay, 'DD/MM/YY'), v_ma_ho, 'Mủ nước', v_chung_nhan, v_ngay, 'Đang nhận',
            to_jsonb(v_refs), v_tong_tuoi, v_tong_kho, NULLIF(v_nguon, ''), true)
    RETURNING id INTO v_ngan_id;
  ELSE
    UPDATE ngans SET ma_ngan = v_ma_ho || ' · ' || to_char(v_ngay, 'DD/MM/YY'), ten_ngan = v_ma_ho,
      chung_nhan = v_chung_nhan,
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
    tsc_ho_g = v_tsc_ho,
    drc_ho_pct = v_drc_ho,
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
    v_tsc := NULLIF(v_truck->>'tsc_nm_g', '')::numeric;
    INSERT INTO latex_tank_trucks (factory_id, tank_id, trip_ref, ngay, so_xe, chuyen, nguon_goc, khoi_luong_kg,
      tsc_nm_g, drc_nha_may_pct, drc_qlcl_pct, nh3_cap_xe_kg, sort_order)
    VALUES (v_factory, v_tank_id, btrim(v_truck->>'trip_ref'), NULLIF(v_truck->>'ngay', '')::date,
            NULLIF(v_truck->>'so_xe', ''), NULLIF(v_truck->>'chuyen', '')::int, btrim(COALESCE(v_truck->>'nguon_goc', '')),
            (v_truck->>'khoi_luong_kg')::numeric, v_tsc,
            CASE WHEN v_tsc IS NOT NULL THEN ROUND(v_tsc / 10 * 100 * v_he_xe, 2)
                 ELSE NULLIF(v_truck->>'drc_nha_may_pct', '')::numeric END,
            COALESCE((SELECT g.drc FROM latex_trip_production_goc(v_factory, btrim(v_truck->>'trip_ref')) g WHERE g.tuoi > 0),
                     NULLIF(v_truck->>'drc_qlcl_pct', '')::numeric),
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

REVOKE ALL ON FUNCTION latex_tank_save(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION latex_tank_save(JSONB) TO authenticated;

COMMIT;
