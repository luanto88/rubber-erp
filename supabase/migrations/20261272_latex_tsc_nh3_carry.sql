-- 2026-12-13 — Sửa sau test T1–T10 (Mủ nước). CHẠY TAY SAU 20261271, TRƯỚC deploy. Idempotent.
--   1) TSC → DRC: nhập số gam còn lại sau đốt mẫu 10 g; DRC = g / 10 × 100 × hệ số. Hệ số theo nguồn (NT / TM / GC), riêng xe và
--      hồ, theo phiên bản ngày áp dụng (latex_threshold_versions). Cột latex_tank_trucks.tsc_nm_g, latex_tanks.tsc_ho_g
--      (NULL = dữ liệu cũ nhập thẳng DRC).
--   2) NH3 cấp xe Mủ nước: mặc định nh3_cap_mac_dinh_lit (30 lít), phần dư mang sang theo XE (quy 10%) trừ vào lượng cấp ngày
--      sau, nút "Đã trả" ghi latex_nh3_returns. Hồ dùng NH3 theo "bể" của xe trong ngày = Σ cấp ngày đó + dư mang sang.
--   3) latex_tank_close: chặn khi mương thường chưa có pH đánh đông.
--   4) Trigger chặn ngày sản xuất (nháp quét + giao dịch thành phẩm) trước ngày đánh đông của hồ.
-- Mọi CREATE OR REPLACE latex_tank_save / latex_tank_close về sau PHẢI chép từ file này.

BEGIN;

-- ── 1. Hệ số TSC → DRC + NH3 mặc định theo phiên bản ngưỡng ──
ALTER TABLE latex_threshold_versions ADD COLUMN IF NOT EXISTS tsc_he_so_xe_nt NUMERIC(6,4) NOT NULL DEFAULT 0.89;
ALTER TABLE latex_threshold_versions ADD COLUMN IF NOT EXISTS tsc_he_so_xe_tm NUMERIC(6,4) NOT NULL DEFAULT 0.89;
ALTER TABLE latex_threshold_versions ADD COLUMN IF NOT EXISTS tsc_he_so_xe_gc NUMERIC(6,4) NOT NULL DEFAULT 0.89;
ALTER TABLE latex_threshold_versions ADD COLUMN IF NOT EXISTS tsc_he_so_ho_nt NUMERIC(6,4) NOT NULL DEFAULT 0.882;
ALTER TABLE latex_threshold_versions ADD COLUMN IF NOT EXISTS tsc_he_so_ho_tm NUMERIC(6,4) NOT NULL DEFAULT 0.882;
ALTER TABLE latex_threshold_versions ADD COLUMN IF NOT EXISTS tsc_he_so_ho_gc NUMERIC(6,4) NOT NULL DEFAULT 0.882;
ALTER TABLE latex_threshold_versions ADD COLUMN IF NOT EXISTS nh3_cap_mac_dinh_lit NUMERIC(10,2) NOT NULL DEFAULT 30;
COMMENT ON COLUMN latex_threshold_versions.tsc_he_so_xe_nt IS 'Hệ số quy đổi TSC → DRC cho xe mủ nguồn Nông trường (DRC = g/10×100×hệ số).';
COMMENT ON COLUMN latex_threshold_versions.nh3_cap_mac_dinh_lit IS 'Lượng NH3 (lít thực pha) cấp mặc định cho mỗi xe Mủ nước / ngày, đã trừ phần dư chưa trả.';

ALTER TABLE latex_tank_trucks ADD COLUMN IF NOT EXISTS tsc_nm_g NUMERIC(8,3) NULL;
ALTER TABLE latex_tanks ADD COLUMN IF NOT EXISTS tsc_ho_g NUMERIC(8,3) NULL;
COMMENT ON COLUMN latex_tank_trucks.tsc_nm_g IS 'Gam còn lại sau khi đốt 10 g mủ (tổ đánh đông). DRC NM tự tính theo hệ số. NULL = nhập DRC thẳng (dữ liệu cũ).';
COMMENT ON COLUMN latex_tanks.tsc_ho_g IS 'Gam còn lại sau khi đốt 10 g mủ hồ. DRC hồ tự tính theo hệ số. NULL = dữ liệu cũ.';

-- Hệ số theo phiên bản hiệu lực tại ngày + nhóm nguồn ('nt'|'tm'|'gc') + loại ('xe'|'ho').
CREATE OR REPLACE FUNCTION latex_tsc_factor(p_factory UUID, p_ngay DATE, p_group TEXT, p_kind TEXT)
RETURNS NUMERIC LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v latex_threshold_versions%ROWTYPE;
BEGIN
  SELECT * INTO v FROM latex_threshold_versions
  WHERE factory_id = p_factory AND ap_dung_tu <= p_ngay ORDER BY ap_dung_tu DESC LIMIT 1;
  IF NOT FOUND THEN
    SELECT * INTO v FROM latex_threshold_versions WHERE factory_id = p_factory ORDER BY ap_dung_tu ASC LIMIT 1;
  END IF;
  IF NOT FOUND THEN RETURN CASE WHEN p_kind = 'ho' THEN 0.882 ELSE 0.89 END; END IF;
  RETURN CASE
    WHEN p_kind = 'ho' AND p_group = 'tm' THEN v.tsc_he_so_ho_tm
    WHEN p_kind = 'ho' AND p_group = 'gc' THEN v.tsc_he_so_ho_gc
    WHEN p_kind = 'ho' THEN v.tsc_he_so_ho_nt
    WHEN p_group = 'tm' THEN v.tsc_he_so_xe_tm
    WHEN p_group = 'gc' THEN v.tsc_he_so_xe_gc
    ELSE v.tsc_he_so_xe_nt
  END;
END $$;

-- ── 2. NH3 dư theo xe ──
CREATE TABLE IF NOT EXISTS latex_nh3_returns (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  factory_id    UUID NOT NULL REFERENCES factories(id),
  so_xe         TEXT NOT NULL,
  ngay          DATE NOT NULL,
  luong_quy10   NUMERIC(12,3) NOT NULL CHECK (luong_quy10 > 0),
  ghi_chu       TEXT NULL,
  xac_nhan_boi  UUID REFERENCES auth.users(id) DEFAULT auth.uid(),
  xac_nhan_luc  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_latex_nh3_returns_xe ON latex_nh3_returns (factory_id, upper(btrim(so_xe)), ngay);
ALTER TABLE latex_nh3_returns ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS latex_nh3_returns_select ON latex_nh3_returns;
CREATE POLICY latex_nh3_returns_select ON latex_nh3_returns FOR SELECT TO authenticated
  USING (factory_id = current_profile_factory_id());
-- Không có policy ghi: chỉ qua RPC latex_nh3_return_confirm.

-- NH3 cấp (quy 10%) của xe trên các phiếu Điều xe Mủ nước, ngày trong [p_from, p_to] (NULL = không giới hạn).
CREATE OR REPLACE FUNCTION latex_nh3_xe_cap10(p_factory UUID, p_so_xe TEXT, p_from DATE, p_to DATE)
RETURNS NUMERIC LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(SUM(ROUND(
      COALESCE(NULLIF(replace(btrim(COALESCE(r->>'nh3_cap', '')), ',', '.'), '')::numeric, 0)
      * COALESCE(NULLIF(replace(btrim(COALESCE(r->>'nh3_c_pct', '')), ',', '.'), '')::numeric, 5) / 10, 3)), 0)
  FROM dispatch_entries e
  CROSS JOIN LATERAL jsonb_array_elements(COALESCE(e.rows, '[]'::jsonb)) r
  WHERE e.factory_id = p_factory
    AND upper(btrim(COALESCE(r->>'so_xe', ''))) = upper(btrim(p_so_xe))
    AND COALESCE(NULLIF(r->>'day_chuyen', ''), e.day_chuyen) = 'Mủ nước'
    AND (p_from IS NULL OR public.dispatch_entry_iso_date(e.ngay) >= p_from)
    AND (p_to IS NULL OR public.dispatch_entry_iso_date(e.ngay) <= p_to)
$$;

-- Dư mang sang ĐẦU ngày p_ngay (quy 10%) = cấp trước ngày − dùng trước ngày − đã trả (tới hết ngày). Âm ⇒ 0.
CREATE OR REPLACE FUNCTION latex_nh3_xe_balance(p_factory UUID, p_so_xe TEXT, p_ngay DATE)
RETURNS NUMERIC LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT GREATEST(0, ROUND(
      latex_nh3_xe_cap10(p_factory, p_so_xe, NULL, p_ngay - 1)
    - COALESCE((SELECT SUM(tr.nh3_cap_xe_kg) FROM latex_tank_trucks tr
                WHERE tr.factory_id = p_factory AND upper(btrim(tr.so_xe)) = upper(btrim(p_so_xe)) AND tr.ngay < p_ngay), 0)
    - COALESCE((SELECT SUM(rt.luong_quy10) FROM latex_nh3_returns rt
                WHERE rt.factory_id = p_factory AND upper(btrim(rt.so_xe)) = upper(btrim(p_so_xe)) AND rt.ngay <= p_ngay), 0)
  , 3))
$$;

-- Dư mang sang của nhiều xe (màn Điều xe / form hồ).
CREATE OR REPLACE FUNCTION latex_nh3_xe_balances(p_ngay DATE, p_so_xes TEXT[])
RETURNS TABLE (so_xe TEXT, du_quy10 NUMERIC, da_tra_quy10 NUMERIC)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT x, latex_nh3_xe_balance(public.current_profile_factory_id(), x, p_ngay),
    COALESCE((SELECT SUM(rt.luong_quy10) FROM latex_nh3_returns rt
              WHERE rt.factory_id = public.current_profile_factory_id()
                AND upper(btrim(rt.so_xe)) = upper(btrim(x)) AND rt.ngay = p_ngay), 0)
  FROM unnest(p_so_xes) AS x
  WHERE public.current_profile_factory_id() IS NOT NULL AND btrim(COALESCE(x, '')) <> ''
$$;

-- "Đã trả": ghi trả toàn bộ phần dư mang sang ngày p_ngay của xe.
CREATE OR REPLACE FUNCTION latex_nh3_return_confirm(p_so_xe TEXT, p_ngay DATE)
RETURNS NUMERIC LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_factory UUID := public.current_profile_factory_id();
  v_du NUMERIC;
BEGIN
  IF auth.uid() IS NULL OR v_factory IS NULL THEN RAISE EXCEPTION 'Phiên đăng nhập không hợp lệ.'; END IF;
  IF NOT (public.current_profile_is_admin()
          OR public.current_profile_has_permission('dispatch.edit')
          OR public.current_profile_has_permission('dispatch.create')) THEN
    RAISE EXCEPTION 'Bạn không có quyền xác nhận trả NH3.';
  END IF;
  IF btrim(COALESCE(p_so_xe, '')) = '' OR p_ngay IS NULL THEN RAISE EXCEPTION 'Thiếu xe hoặc ngày.'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('latex_nh3_return:' || v_factory::text || ':' || upper(btrim(p_so_xe))));
  v_du := latex_nh3_xe_balance(v_factory, p_so_xe, p_ngay);
  IF v_du <= 0 THEN RAISE EXCEPTION 'Xe % không còn NH3 dư.', p_so_xe; END IF;
  INSERT INTO latex_nh3_returns (factory_id, so_xe, ngay, luong_quy10)
  VALUES (v_factory, upper(btrim(p_so_xe)), p_ngay, v_du);
  RETURN v_du;
END $$;

-- ── 3. latex_tank_save (chép từ 20261260 + TSC + NH3 theo bể xe trong ngày) ──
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

-- ── 4. latex_tank_close (chép từ 20261251 + pH đánh đông mọi mương thường) ──
CREATE OR REPLACE FUNCTION latex_tank_close(p_tank_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_t latex_tanks%ROWTYPE;
  v_status TEXT;
  v_thieu_ph TEXT;
BEGIN
  IF NOT latex_can_edit(false) THEN RAISE EXCEPTION 'Bạn không có quyền đóng hồ.'; END IF;
  SELECT * INTO v_t FROM latex_tanks WHERE id = p_tank_id AND factory_id = public.current_profile_factory_id() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy hồ.'; END IF;
  SELECT trang_thai INTO v_status FROM ngans WHERE id = v_t.ngan_id FOR UPDATE;
  IF v_status <> 'Đang nhận' THEN RAISE EXCEPTION 'Chỉ đóng được hồ đang nhận.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM latex_tank_trucks WHERE tank_id = p_tank_id) THEN RAISE EXCEPTION 'Hồ chưa có xe mủ.'; END IF;
  IF v_t.csr_du_kien IS NULL THEN RAISE EXCEPTION 'Chưa chọn chủng loại dự kiến.'; END IF;
  IF v_t.gio_bat_dau_rot IS NULL OR v_t.gio_ket_thuc_rot IS NULL OR v_t.so_muong <= 0 OR v_t.gio_can_du_kien_1 IS NULL THEN
    RAISE EXCEPTION 'Chưa đủ giờ rót, số mương và giờ cán mương 1.';
  END IF;
  SELECT string_agg(so_muong, ', ' ORDER BY sort_order) INTO v_thieu_ph
  FROM latex_tank_troughs WHERE tank_id = p_tank_id AND NOT la_bot AND ph_danh_dong IS NULL;
  IF v_thieu_ph IS NOT NULL THEN RAISE EXCEPTION 'Chưa nhập pH đánh đông cho %.', v_thieu_ph; END IF;
  UPDATE ngans SET trang_thai = 'Đóng', ngay_kt = v_t.ngay_danh_dong, updated_at = now() WHERE id = v_t.ngan_id;
  UPDATE latex_tanks SET dong_luc = now(), dong_boi = auth.uid() WHERE id = p_tank_id;
END;
$$;

-- ── 5. Ngày sản xuất không được trước ngày đánh đông của hồ ──
CREATE OR REPLACE FUNCTION latex_assert_tank_production_date(p_ngan_id UUID, p_ngay DATE)
RETURNS VOID LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE v_ho TEXT; v_dd DATE;
BEGIN
  IF p_ngan_id IS NULL OR p_ngay IS NULL THEN RETURN; END IF;
  SELECT t.ma_ho, t.ngay_danh_dong INTO v_ho, v_dd FROM latex_tanks t WHERE t.ngan_id = p_ngan_id LIMIT 1;
  IF v_dd IS NOT NULL AND p_ngay < v_dd THEN
    RAISE EXCEPTION 'Hồ % đánh đông % — ngày sản xuất % không được trước ngày này.',
      v_ho, to_char(v_dd, 'DD/MM/YYYY'), to_char(p_ngay, 'DD/MM/YYYY');
  END IF;
END $$;

CREATE OR REPLACE FUNCTION trg_lot_tx_tank_date() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.ngay_nhap IS NOT DISTINCT FROM OLD.ngay_nhap AND NEW.ngan_id IS NOT DISTINCT FROM OLD.ngan_id THEN
    RETURN NEW;
  END IF;
  PERFORM latex_assert_tank_production_date(NEW.ngan_id, NEW.ngay_nhap);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_lot_transactions_tank_date ON lot_transactions;
CREATE TRIGGER trg_lot_transactions_tank_date BEFORE INSERT OR UPDATE ON lot_transactions
  FOR EACH ROW EXECUTE FUNCTION trg_lot_tx_tank_date();

CREATE OR REPLACE FUNCTION trg_confirm_draft_tank_date() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.ngay_sx IS NOT DISTINCT FROM OLD.ngay_sx AND NEW.ngan_id IS NOT DISTINCT FROM OLD.ngan_id THEN
    RETURN NEW;
  END IF;
  PERFORM latex_assert_tank_production_date(NEW.ngan_id, NEW.ngay_sx);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_product_confirm_drafts_tank_date ON product_confirm_drafts;
CREATE TRIGGER trg_product_confirm_drafts_tank_date BEFORE INSERT OR UPDATE ON product_confirm_drafts
  FOR EACH ROW EXECUTE FUNCTION trg_confirm_draft_tank_date();

-- ── Quyền ──
REVOKE ALL ON FUNCTION latex_tsc_factor(UUID, DATE, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION latex_tsc_factor(UUID, DATE, TEXT, TEXT) TO authenticated, service_role;
REVOKE ALL ON FUNCTION latex_nh3_xe_cap10(UUID, TEXT, DATE, DATE) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION latex_nh3_xe_cap10(UUID, TEXT, DATE, DATE) TO service_role;
REVOKE ALL ON FUNCTION latex_nh3_xe_balance(UUID, TEXT, DATE) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION latex_nh3_xe_balance(UUID, TEXT, DATE) TO service_role;
REVOKE ALL ON FUNCTION latex_nh3_xe_balances(DATE, TEXT[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION latex_nh3_xe_balances(DATE, TEXT[]) TO authenticated;
REVOKE ALL ON FUNCTION latex_nh3_return_confirm(TEXT, DATE) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION latex_nh3_return_confirm(TEXT, DATE) TO authenticated;
REVOKE ALL ON FUNCTION latex_tank_save(JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION latex_tank_save(JSONB) TO authenticated;
REVOKE ALL ON FUNCTION latex_tank_close(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION latex_tank_close(UUID) TO authenticated;
REVOKE ALL ON FUNCTION latex_assert_tank_production_date(UUID, DATE) FROM PUBLIC;

COMMIT;
