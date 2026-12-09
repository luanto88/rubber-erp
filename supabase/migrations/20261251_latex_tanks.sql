-- 2026-12-08 — Dây chuyền Mủ nước Đợt 1: Hồ hỗn hợp → Xe mủ → Mương.
-- Mỗi Hồ = 1 bản ghi ngans (loai_nl = 'Mủ nước') + 1 dòng latex_tanks (1-1 qua ngan_id) ⇒ Thành phẩm,
-- EUDR, QR, Xuất hàng giữ nguyên đường đi qua ngan_id.
-- Trạng thái hồ (dùng tên Ngăn lưu): Đang nhận → Đóng (tay) → Đang sản xuất (tự, giờ cán mương 1 − 2h)
-- → Đã sản xuất (tự khi mọi kiện dự đoán của hồ đã quét, hoặc tay khi TP ≥ 90% tấn dự kiến).
-- Chạy tay trên Supabase SQL Editor TRƯỚC deploy, SAU 20261250. Idempotent.
-- Mọi CREATE OR REPLACE sync_ngan_production_status về sau PHẢI chép từ file này.

-- ─────────────────────────── Bảng ───────────────────────────
-- Cờ đánh dấu ngăn là Hồ hỗn hợp: code tính lại KL theo chuyến / quy tắc 21 ngày bỏ qua hồ.
ALTER TABLE ngans ADD COLUMN IF NOT EXISTS la_ho BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS latex_tanks (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  factory_id         UUID NOT NULL REFERENCES factories(id),
  ngan_id            UUID NOT NULL UNIQUE REFERENCES ngans(id) ON DELETE CASCADE,
  ngay_danh_dong     DATE NOT NULL,
  vi_tri             TEXT NOT NULL CHECK (char_length(btrim(vi_tri)) BETWEEN 1 AND 10), -- H11 = hồ 1 lần 1, H12, H21, H22…
  ma_ho              TEXT NOT NULL,                       -- = vi_tri
  csr_du_kien        TEXT NULL,
  nguon_goc          TEXT NOT NULL DEFAULT '',            -- ký hiệu nguồn (danh mục ghi chú); '' = Nông trường
  the_tich_lit       NUMERIC(14,2) NULL CHECK (the_tich_lit IS NULL OR the_tich_lit > 0),
  ph_dau             NUMERIC(5,2) NULL,
  ph_co_has          NUMERIC(5,2) NULL,                   -- chỉ CV50/CV60
  mooney_test_nhanh  NUMERIC(6,2) NULL,                   -- chỉ CV50/CV60
  lp152_g_per_tan    NUMERIC(10,3) NULL,                  -- chỉ CV50/CV60
  -- Chụp từ Kiểm soát quá trình (bản mới nhất theo dây chuyền + CSR)
  process_param_id   UUID NULL REFERENCES process_params(id) ON DELETE SET NULL,
  nhiet_do_dau_1     NUMERIC(6,2) NULL,
  nhiet_do_dau_2     NUMERIC(6,2) NULL,
  thoi_gian_say      NUMERIC(8,2) NULL,
  cong_suat_tan_gio  NUMERIC(6,2) NULL,
  -- Rót hồ → mương
  gio_bat_dau_rot    TIMESTAMPTZ NULL,
  gio_ket_thuc_rot   TIMESTAMPTZ NULL,
  so_muong           INTEGER NOT NULL DEFAULT 0 CHECK (so_muong >= 0 AND so_muong <= 60),
  gio_can_du_kien_1  TIMESTAMPTZ NULL,
  ghi_chu            TEXT NULL,
  dong_luc           TIMESTAMPTZ NULL,
  dong_boi           UUID NULL REFERENCES auth.users(id),
  hoan_tat_luc       TIMESTAMPTZ NULL,
  hoan_tat_boi       UUID NULL REFERENCES auth.users(id),
  created_by         UUID NULL REFERENCES auth.users(id),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by         UUID NULL REFERENCES auth.users(id),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (gio_ket_thuc_rot IS NULL OR gio_bat_dau_rot IS NULL OR gio_ket_thuc_rot >= gio_bat_dau_rot)
);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_latex_tanks_code ON latex_tanks (factory_id, ngay_danh_dong, upper(btrim(vi_tri)));
CREATE INDEX IF NOT EXISTS idx_latex_tanks_factory_ngay ON latex_tanks (factory_id, ngay_danh_dong DESC);

CREATE TABLE IF NOT EXISTS latex_tank_trucks (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  factory_id        UUID NOT NULL REFERENCES factories(id),
  tank_id           UUID NOT NULL REFERENCES latex_tanks(id) ON DELETE CASCADE,
  trip_ref          TEXT NOT NULL,                          -- dispatch_entry_id::row_id (như ngans.trips)
  ngay              DATE NULL,                              -- ngày của chuyến
  so_xe             TEXT NULL,
  chuyen            INTEGER NULL,
  nguon_goc         TEXT NOT NULL DEFAULT '',               -- ký hiệu của chuyến Điều xe
  khoi_luong_kg     NUMERIC(14,2) NOT NULL CHECK (khoi_luong_kg > 0),
  drc_nha_may_pct   NUMERIC(6,2) NULL CHECK (drc_nha_may_pct IS NULL OR (drc_nha_may_pct > 0 AND drc_nha_may_pct <= 100)),
  quy_kho_nm_kg     NUMERIC(14,2) GENERATED ALWAYS AS (ROUND(khoi_luong_kg * COALESCE(drc_nha_may_pct, 0) / 100, 2)) STORED,
  sort_order        INTEGER NOT NULL DEFAULT 0,
  UNIQUE (tank_id, trip_ref)
);
CREATE INDEX IF NOT EXISTS idx_latex_tank_trucks_trip ON latex_tank_trucks (factory_id, trip_ref);

CREATE TABLE IF NOT EXISTS latex_tank_troughs (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  factory_id           UUID NOT NULL REFERENCES factories(id),
  tank_id              UUID NOT NULL REFERENCES latex_tanks(id) ON DELETE CASCADE,
  so_muong             TEXT NOT NULL,                       -- 'M1'..'MN' | 'Bọt'
  la_bot               BOOLEAN NOT NULL DEFAULT false,
  thoi_luong_rot_phut  NUMERIC(8,2) NULL,
  gio_danh_dong        TIMESTAMPTZ NULL,
  kl_uoc_tinh_kg       NUMERIC(14,2) NULL,
  gio_can_du_kien      TIMESTAMPTZ NULL,
  ph_danh_dong         NUMERIC(5,2) NULL,
  gio_can_thuc_te      TIMESTAMPTZ NULL,
  ghi_chu              TEXT NULL,
  sort_order           INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_latex_tank_troughs_tank ON latex_tank_troughs (tank_id, sort_order);

-- ─────────────────────────── RLS: chỉ đọc theo nhà máy, ghi qua RPC ───────────────────────────
ALTER TABLE latex_tanks ENABLE ROW LEVEL SECURITY;
ALTER TABLE latex_tank_trucks ENABLE ROW LEVEL SECURITY;
ALTER TABLE latex_tank_troughs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS latex_tanks_select ON latex_tanks;
CREATE POLICY latex_tanks_select ON latex_tanks FOR SELECT TO authenticated
  USING (factory_id = public.current_profile_factory_id());
DROP POLICY IF EXISTS latex_tank_trucks_select ON latex_tank_trucks;
CREATE POLICY latex_tank_trucks_select ON latex_tank_trucks FOR SELECT TO authenticated
  USING (factory_id = public.current_profile_factory_id());
DROP POLICY IF EXISTS latex_tank_troughs_select ON latex_tank_troughs;
CREATE POLICY latex_tank_troughs_select ON latex_tank_troughs FOR SELECT TO authenticated
  USING (factory_id = public.current_profile_factory_id());

-- ─────────────────────────── Hàm phụ ───────────────────────────
-- Nhóm nguồn theo ký hiệu: TM… ⇒ tm, GC… ⇒ gc, còn lại ⇒ nt.
CREATE OR REPLACE FUNCTION latex_nguon_group(p_note TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN upper(btrim(COALESCE(p_note, ''))) LIKE 'TM%' THEN 'tm'
    WHEN upper(btrim(COALESCE(p_note, ''))) LIKE 'GC%' THEN 'gc'
    ELSE 'nt'
  END
$$;

-- KL mủ nước tươi của 1 chuyến Điều xe (nguồn thật: dispatch_entries.rows JSONB).
CREATE OR REPLACE FUNCTION latex_trip_fresh_kg(p_factory_id UUID, p_trip_ref TEXT)
RETURNS NUMERIC LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE(NULLIF(btrim(r->>'kl_mn'), '')::numeric, 0)
  FROM dispatch_entries e
  CROSS JOIN LATERAL jsonb_array_elements(COALESCE(e.rows, '[]'::jsonb)) r
  WHERE e.factory_id = p_factory_id
    AND e.id::text = split_part(p_trip_ref, '::', 1)
    AND COALESCE(NULLIF(r->>'row_id', ''), r->>'uid') = split_part(p_trip_ref, '::', 2)
  LIMIT 1
$$;

-- Tấn TP thật của 1 ngăn/hồ (giao dịch + lô mồ côi, như loadStorageLots).
CREATE OR REPLACE FUNCTION latex_tank_real_kg(p_ngan_id UUID)
RETURNS NUMERIC LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT COALESCE((SELECT SUM(lt.so_kg) FROM lot_transactions lt WHERE lt.ngan_id = p_ngan_id), 0)
       + COALESCE((SELECT SUM(l.tong_kg) FROM lots l
                   WHERE l.ngan_id = p_ngan_id
                     AND NOT EXISTS (SELECT 1 FROM lot_transactions x WHERE x.lot_id = l.id)), 0)
$$;

-- Số kiện dự đoán còn hiệu lực trỏ vào hồ, và số kiện trong đó đã có bành thật.
CREATE OR REPLACE FUNCTION latex_tank_kien_progress(p_ngan_id UUID, OUT du_kien INTEGER, OUT da_quet INTEGER)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH k AS (
    SELECT p.factory_id, p.ma_lo, x.kien
    FROM lot_prediction_lots p
    CROSS JOIN LATERAL (VALUES ('a', p.kien_a_ngan_id), ('b', p.kien_b_ngan_id),
                               ('c', p.kien_c_ngan_id), ('d', p.kien_d_ngan_id)) AS x(kien, ngan_id)
    WHERE x.ngan_id = p_ngan_id AND p.trang_thai <> 'Hủy'
  ), real AS (
    SELECT k.ma_lo, k.kien,
      COALESCE((SELECT SUM(CASE k.kien WHEN 'a' THEN lt.kien_a WHEN 'b' THEN lt.kien_b
                                       WHEN 'c' THEN lt.kien_c ELSE lt.kien_d END)
                FROM lots l JOIN lot_transactions lt ON lt.lot_id = l.id
                WHERE l.factory_id = k.factory_id AND l.ma_lo = k.ma_lo), 0) AS banh
    FROM k
  )
  SELECT COUNT(*)::int, COUNT(*) FILTER (WHERE banh > 0)::int FROM real
$$;

CREATE OR REPLACE FUNCTION latex_can_edit(p_create BOOLEAN)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.current_profile_is_admin()
      OR public.current_profile_has_permission(CASE WHEN p_create THEN 'storage.create' ELSE 'storage.edit' END)
$$;

-- ─────────────────────────── Lưu hồ ───────────────────────────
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
  v_used      NUMERIC;
  v_kl        NUMERIC;
  v_idx       INTEGER := 0;
  v_tong_tuoi NUMERIC := 0;
  v_tong_kho  NUMERIC := 0;
BEGIN
  IF v_uid IS NULL OR v_factory IS NULL THEN RAISE EXCEPTION 'Phiên đăng nhập không hợp lệ.'; END IF;
  IF NOT latex_can_edit(v_tank_id IS NULL) THEN RAISE EXCEPTION 'Bạn không có quyền lưu hồ.'; END IF;
  IF v_ngay IS NULL THEN RAISE EXCEPTION 'Thiếu ngày đánh đông.'; END IF;
  IF v_ma_ho = '' OR char_length(v_ma_ho) > 10 THEN RAISE EXCEPTION 'Vị trí hồ 1–10 ký tự (vd H11).'; END IF;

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

  -- Xe: kiểm nguồn + KL còn lại của chuyến (cộng mọi hồ khác)
  FOR v_truck IN SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'trucks', '[]'::jsonb)) LOOP
    v_ref := btrim(COALESCE(v_truck->>'trip_ref', ''));
    IF v_ref = '' THEN RAISE EXCEPTION 'Xe chưa gắn chuyến Điều xe.'; END IF;
    IF v_ref = ANY(v_refs) THEN RAISE EXCEPTION 'Một chuyến chỉ được thêm 1 lần trong hồ.'; END IF;
    v_refs := v_refs || v_ref;
    v_kl := NULLIF(v_truck->>'khoi_luong_kg', '')::numeric;
    IF v_kl IS NULL OR v_kl <= 0 THEN RAISE EXCEPTION 'KL đổ hồ của xe % phải lớn hơn 0.', COALESCE(v_truck->>'so_xe', ''); END IF;
    IF latex_nguon_group(v_truck->>'nguon_goc') <> latex_nguon_group(v_nguon) THEN
      RAISE EXCEPTION 'Xe % khác nguồn gốc với hồ.', COALESCE(v_truck->>'so_xe', '');
    END IF;
    v_fresh := latex_trip_fresh_kg(v_factory, v_ref);
    IF v_fresh IS NULL THEN RAISE EXCEPTION 'Chuyến của xe % không còn trong Điều xe.', COALESCE(v_truck->>'so_xe', ''); END IF;
    SELECT COALESCE(SUM(t.khoi_luong_kg), 0) INTO v_used
    FROM latex_tank_trucks t WHERE t.factory_id = v_factory AND t.trip_ref = v_ref AND t.tank_id IS DISTINCT FROM v_tank_id;
    IF v_used + v_kl > v_fresh + 0.5 THEN
      RAISE EXCEPTION 'Xe %: đổ % kg vượt phần còn lại % kg của chuyến.',
        COALESCE(v_truck->>'so_xe', ''), v_kl, GREATEST(v_fresh - v_used, 0);
    END IF;
    v_tong_tuoi := v_tong_tuoi + v_kl;
    v_tong_kho := v_tong_kho + ROUND(v_kl * COALESCE(NULLIF(v_truck->>'drc_nha_may_pct', '')::numeric, 0) / 100, 2);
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
    ph_dau = NULLIF(p_payload->>'ph_dau', '')::numeric,
    ph_co_has = NULLIF(p_payload->>'ph_co_has', '')::numeric,
    mooney_test_nhanh = NULLIF(p_payload->>'mooney_test_nhanh', '')::numeric,
    lp152_g_per_tan = NULLIF(p_payload->>'lp152_g_per_tan', '')::numeric,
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
    INSERT INTO latex_tank_trucks (factory_id, tank_id, trip_ref, ngay, so_xe, chuyen, nguon_goc, khoi_luong_kg, drc_nha_may_pct, sort_order)
    VALUES (v_factory, v_tank_id, btrim(v_truck->>'trip_ref'), NULLIF(v_truck->>'ngay', '')::date,
            NULLIF(v_truck->>'so_xe', ''), NULLIF(v_truck->>'chuyen', '')::int, btrim(COALESCE(v_truck->>'nguon_goc', '')),
            (v_truck->>'khoi_luong_kg')::numeric, NULLIF(v_truck->>'drc_nha_may_pct', '')::numeric, v_idx);
  END LOOP;

  DELETE FROM latex_tank_troughs WHERE tank_id = v_tank_id;
  v_idx := 0;
  FOR v_trough IN SELECT * FROM jsonb_array_elements(COALESCE(p_payload->'troughs', '[]'::jsonb)) LOOP
    v_idx := v_idx + 1;
    INSERT INTO latex_tank_troughs (factory_id, tank_id, so_muong, la_bot, thoi_luong_rot_phut, gio_danh_dong,
      kl_uoc_tinh_kg, gio_can_du_kien, ph_danh_dong, gio_can_thuc_te, ghi_chu, sort_order)
    VALUES (v_factory, v_tank_id, COALESCE(NULLIF(v_trough->>'so_muong', ''), 'M' || v_idx),
      COALESCE((v_trough->>'la_bot')::boolean, false),
      NULLIF(v_trough->>'thoi_luong_rot_phut', '')::numeric, NULLIF(v_trough->>'gio_danh_dong', '')::timestamptz,
      NULLIF(v_trough->>'kl_uoc_tinh_kg', '')::numeric, NULLIF(v_trough->>'gio_can_du_kien', '')::timestamptz,
      NULLIF(v_trough->>'ph_danh_dong', '')::numeric, NULLIF(v_trough->>'gio_can_thuc_te', '')::timestamptz,
      NULLIF(btrim(COALESCE(v_trough->>'ghi_chu', '')), ''), v_idx);
  END LOOP;

  RETURN v_tank_id;
END;
$$;

-- ─────────────────────────── Đóng / mở lại / xoá ───────────────────────────
CREATE OR REPLACE FUNCTION latex_tank_close(p_tank_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_t latex_tanks%ROWTYPE;
  v_status TEXT;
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
  UPDATE ngans SET trang_thai = 'Đóng', ngay_kt = v_t.ngay_danh_dong, updated_at = now() WHERE id = v_t.ngan_id;
  UPDATE latex_tanks SET dong_luc = now(), dong_boi = auth.uid() WHERE id = p_tank_id;
END;
$$;

CREATE OR REPLACE FUNCTION latex_tank_reopen(p_tank_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_t latex_tanks%ROWTYPE;
  v_status TEXT;
BEGIN
  IF NOT public.current_profile_is_admin() THEN RAISE EXCEPTION 'Chỉ admin mở lại được hồ.'; END IF;
  SELECT * INTO v_t FROM latex_tanks WHERE id = p_tank_id AND factory_id = public.current_profile_factory_id() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy hồ.'; END IF;
  SELECT trang_thai INTO v_status FROM ngans WHERE id = v_t.ngan_id FOR UPDATE;
  IF v_status = 'Đóng' THEN
    UPDATE ngans SET trang_thai = 'Đang nhận', ngay_kt = NULL, updated_at = now() WHERE id = v_t.ngan_id;
    UPDATE latex_tanks SET dong_luc = NULL, dong_boi = NULL WHERE id = p_tank_id;
  ELSIF v_status = 'Đã sản xuất' THEN
    UPDATE ngans SET trang_thai = 'Đang sản xuất', updated_at = now() WHERE id = v_t.ngan_id;
    UPDATE latex_tanks SET hoan_tat_luc = NULL, hoan_tat_boi = NULL WHERE id = p_tank_id;
  ELSE
    RAISE EXCEPTION 'Hồ không ở trạng thái mở lại được.';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION latex_tank_delete(p_tank_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_t latex_tanks%ROWTYPE;
  v_status TEXT;
BEGIN
  IF NOT (public.current_profile_is_admin() OR public.current_profile_has_permission('storage.delete')) THEN
    RAISE EXCEPTION 'Bạn không có quyền xoá hồ.';
  END IF;
  SELECT * INTO v_t FROM latex_tanks WHERE id = p_tank_id AND factory_id = public.current_profile_factory_id() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy hồ.'; END IF;
  SELECT trang_thai INTO v_status FROM ngans WHERE id = v_t.ngan_id;
  IF EXISTS (SELECT 1 FROM lot_transactions WHERE ngan_id = v_t.ngan_id)
     OR EXISTS (SELECT 1 FROM lots WHERE ngan_id = v_t.ngan_id) THEN
    RAISE EXCEPTION 'Hồ đã có thành phẩm — không xoá được.';
  END IF;
  IF EXISTS (SELECT 1 FROM lot_prediction_lots
             WHERE trang_thai <> 'Hủy' AND v_t.ngan_id IN (kien_a_ngan_id, kien_b_ngan_id, kien_c_ngan_id, kien_d_ngan_id)) THEN
    RAISE EXCEPTION 'Hồ đã có lô dự đoán — huỷ dự đoán trước.';
  END IF;
  IF v_status <> 'Đang nhận' AND NOT public.current_profile_is_admin() THEN
    RAISE EXCEPTION 'Chỉ xoá được hồ đang nhận.';
  END IF;
  DELETE FROM ngans WHERE id = v_t.ngan_id; -- CASCADE xoá hồ, xe, mương
END;
$$;

-- Đóng → Đang sản xuất khi tới giờ cán mương 1 − 2 giờ. Gọi khi mở các màn liên quan; idempotent.
CREATE OR REPLACE FUNCTION latex_tanks_promote_ready(p_factory_id UUID)
RETURNS INTEGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_n INTEGER;
BEGIN
  IF p_factory_id IS DISTINCT FROM public.current_profile_factory_id() THEN RETURN 0; END IF;
  UPDATE ngans n SET trang_thai = 'Đang sản xuất', updated_at = now()
  FROM latex_tanks t
  WHERE t.ngan_id = n.id AND t.factory_id = p_factory_id AND n.trang_thai = 'Đóng'
    AND t.gio_can_du_kien_1 IS NOT NULL AND now() >= t.gio_can_du_kien_1 - interval '2 hours';
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;

-- Đang sản xuất → Đã sản xuất bằng tay khi TP thật ≥ 90% tấn dự kiến (quy khô Nhà máy).
CREATE OR REPLACE FUNCTION latex_tank_mark_done(p_tank_id UUID)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_t latex_tanks%ROWTYPE;
  v_status TEXT;
  v_kho NUMERIC;
  v_real NUMERIC;
BEGIN
  IF NOT (public.current_profile_is_admin() OR public.current_profile_has_permission('product.confirm_scan')
          OR public.current_profile_has_permission('storage.edit')) THEN
    RAISE EXCEPTION 'Bạn không có quyền đánh dấu hồ đã sản xuất.';
  END IF;
  SELECT * INTO v_t FROM latex_tanks WHERE id = p_tank_id AND factory_id = public.current_profile_factory_id() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy hồ.'; END IF;
  SELECT trang_thai, tong_kho INTO v_status, v_kho FROM ngans WHERE id = v_t.ngan_id FOR UPDATE;
  IF v_status <> 'Đang sản xuất' THEN RAISE EXCEPTION 'Hồ không đang sản xuất.'; END IF;
  v_real := latex_tank_real_kg(v_t.ngan_id);
  IF COALESCE(v_kho, 0) <= 0 OR v_real < 0.9 * v_kho THEN
    RAISE EXCEPTION 'Thành phẩm mới đạt % kg / % kg dự kiến (cần ≥ 90%%).', ROUND(v_real), ROUND(COALESCE(v_kho, 0));
  END IF;
  UPDATE ngans SET trang_thai = 'Đã sản xuất', updated_at = now() WHERE id = v_t.ngan_id;
  UPDATE latex_tanks SET hoan_tat_luc = now(), hoan_tat_boi = auth.uid() WHERE id = p_tank_id;
END;
$$;

-- ─────────────────────────── Đồng bộ trạng thái theo sản lượng thật ───────────────────────────
-- Chép từ 20260830_sync_ngan_production_status_orphan_lots.sql + nhánh Hồ Mủ nước.
CREATE OR REPLACE FUNCTION sync_ngan_production_status(p_ngan_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_trang_thai TEXT;
  v_total_kg   NUMERIC;
  v_tank_id    UUID;
  v_du_kien    INTEGER;
  v_da_quet    INTEGER;
BEGIN
  SELECT trang_thai INTO v_trang_thai FROM ngans WHERE id = p_ngan_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- Hồ Mủ nước: không có "Chờ sản xuất", không tự lùi trạng thái. Đang SX → Đã SX khi mọi kiện
  -- dự đoán còn hiệu lực trỏ vào hồ đã có bành thật.
  SELECT id INTO v_tank_id FROM latex_tanks WHERE ngan_id = p_ngan_id;
  IF v_tank_id IS NOT NULL THEN
    IF v_trang_thai <> 'Đang sản xuất' THEN
      RETURN;
    END IF;
    SELECT du_kien, da_quet INTO v_du_kien, v_da_quet FROM latex_tank_kien_progress(p_ngan_id);
    IF v_du_kien > 0 AND v_da_quet >= v_du_kien THEN
      UPDATE ngans SET trang_thai = 'Đã sản xuất', updated_at = now() WHERE id = p_ngan_id;
      UPDATE latex_tanks SET hoan_tat_luc = now() WHERE id = v_tank_id;
    END IF;
    RETURN;
  END IF;

  IF v_trang_thai NOT IN ('Chờ sản xuất', 'Đang sản xuất') THEN
    RETURN;
  END IF;

  SELECT
    COALESCE(SUM(lt.so_kg), 0) + COALESCE((
      SELECT SUM(l.tong_kg)
      FROM lots l
      WHERE l.ngan_id = p_ngan_id
        AND NOT EXISTS (SELECT 1 FROM lot_transactions x WHERE x.lot_id = l.id)
    ), 0)
  INTO v_total_kg
  FROM lot_transactions lt
  WHERE lt.ngan_id = p_ngan_id;

  IF v_total_kg > 0 AND v_trang_thai <> 'Đang sản xuất' THEN
    UPDATE ngans SET trang_thai = 'Đang sản xuất' WHERE id = p_ngan_id;
  ELSIF v_total_kg <= 0 AND v_trang_thai = 'Đang sản xuất' THEN
    UPDATE ngans SET trang_thai = 'Chờ sản xuất' WHERE id = p_ngan_id;
  END IF;
END;
$$;

-- ─────────────────────────── Quyền gọi ───────────────────────────
REVOKE ALL ON FUNCTION latex_tank_save(JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION latex_tank_close(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION latex_tank_reopen(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION latex_tank_delete(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION latex_tanks_promote_ready(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION latex_tank_mark_done(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION latex_trip_fresh_kg(UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION latex_tank_real_kg(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION latex_tank_kien_progress(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION latex_can_edit(BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION latex_tank_save(JSONB) TO authenticated;
GRANT EXECUTE ON FUNCTION latex_tank_close(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION latex_tank_reopen(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION latex_tank_delete(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION latex_tanks_promote_ready(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION latex_tank_mark_done(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION latex_tank_real_kg(UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION latex_tank_kien_progress(UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION latex_trip_fresh_kg(UUID, TEXT) TO authenticated, service_role;

-- ─────────────────────────── Đổi hồ cho kiện ĐÃ QUÉT (Mủ nước) ───────────────────────────
-- Chuyển phần bành của 1 kiện sang hồ khác: giao dịch chỉ chứa kiện đó ⇒ đổi ngan_id; giao dịch chứa
-- nhiều kiện ⇒ tách dòng (giữ ngày / ca / người / created_at, kg chia theo bành). Cập nhật kế hoạch kiện,
-- ghi nhật ký, đồng bộ lô + 2 hồ. CHỈ service_role (server action tự xác thực quyền product.confirm_scan).
CREATE OR REPLACE FUNCTION swap_scanned_kien_tank(
  p_factory_id UUID,
  p_ma_lo TEXT,
  p_kien TEXT,
  p_new_ngan_id UUID,
  p_actor_id UUID,
  p_is_admin BOOLEAN DEFAULT false
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_k        TEXT := lower(btrim(p_kien));
  v_lot      lots%ROWTYPE;
  v_new      ngans%ROWTYPE;
  v_tx       lot_transactions%ROWTYPE;
  v_banh     NUMERIC;
  v_kg       NUMERIC;
  v_total_kg NUMERIC := 0;
  v_old_ids  UUID[] := ARRAY[]::UUID[];
  v_pred     lot_prediction_lots%ROWTYPE;
  v_old_plan UUID;
  v_id       UUID;
BEGIN
  IF v_k NOT IN ('a', 'b', 'c', 'd') THEN RAISE EXCEPTION 'Kiện không hợp lệ.'; END IF;
  SELECT * INTO v_lot FROM lots WHERE factory_id = p_factory_id AND ma_lo = btrim(p_ma_lo) FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy lô %.', p_ma_lo; END IF;
  IF v_lot.trang_thai = 'Xuất hàng' THEN RAISE EXCEPTION 'Lô đã xuất hàng — không đổi hồ được.'; END IF;

  SELECT * INTO v_new FROM ngans WHERE id = p_new_ngan_id AND factory_id = p_factory_id FOR UPDATE;
  IF NOT FOUND OR NOT COALESCE(v_new.la_ho, false) THEN RAISE EXCEPTION 'Hồ đích không hợp lệ.'; END IF;
  IF v_new.trang_thai <> 'Đang sản xuất' THEN RAISE EXCEPTION 'Hồ đích phải đang sản xuất.'; END IF;

  -- Kiểm trước toàn bộ giao dịch chứa kiện
  FOR v_tx IN
    SELECT * FROM lot_transactions WHERE lot_id = v_lot.id
      AND (CASE v_k WHEN 'a' THEN kien_a WHEN 'b' THEN kien_b WHEN 'c' THEN kien_c ELSE kien_d END) > 0
      AND ngan_id <> p_new_ngan_id
    FOR UPDATE
  LOOP
    IF NOT EXISTS (SELECT 1 FROM ngans WHERE id = v_tx.ngan_id AND COALESCE(la_ho, false)) THEN
      RAISE EXCEPTION 'Kiện đang ở ngăn không phải hồ Mủ nước.';
    END IF;
    IF NOT p_is_admin AND public.product_shift_is_locked(p_factory_id, v_tx.ngay_nhap, v_tx.ca) THEN
      RAISE EXCEPTION 'Ca % ngày % đã phê duyệt — chỉ admin đổi được.', v_tx.ca, to_char(v_tx.ngay_nhap, 'DD/MM/YYYY');
    END IF;
    v_banh := CASE v_k WHEN 'a' THEN v_tx.kien_a WHEN 'b' THEN v_tx.kien_b WHEN 'c' THEN v_tx.kien_c ELSE v_tx.kien_d END;
    v_total_kg := v_total_kg + CASE WHEN COALESCE(v_tx.so_banh, 0) > 0 THEN v_tx.so_kg * v_banh / v_tx.so_banh ELSE 0 END;
  END LOOP;
  IF v_total_kg <= 0 THEN RAISE EXCEPTION 'Kiện chưa có bành ở hồ khác để đổi.'; END IF;
  IF latex_tank_real_kg(p_new_ngan_id) + v_total_kg > 1.1 * COALESCE(v_new.tong_kho, 0) + 0.5 THEN
    RAISE EXCEPTION '% sẽ vượt 110%% quy khô nếu nhận thêm kiện này.', v_new.ten_ngan;
  END IF;

  FOR v_tx IN
    SELECT * FROM lot_transactions WHERE lot_id = v_lot.id
      AND (CASE v_k WHEN 'a' THEN kien_a WHEN 'b' THEN kien_b WHEN 'c' THEN kien_c ELSE kien_d END) > 0
      AND ngan_id <> p_new_ngan_id
  LOOP
    v_old_ids := v_old_ids || v_tx.ngan_id;
    v_banh := CASE v_k WHEN 'a' THEN v_tx.kien_a WHEN 'b' THEN v_tx.kien_b WHEN 'c' THEN v_tx.kien_c ELSE v_tx.kien_d END;
    IF v_banh >= COALESCE(v_tx.so_banh, 0) THEN
      UPDATE lot_transactions SET ngan_id = p_new_ngan_id WHERE id = v_tx.id;
    ELSE
      v_kg := CASE WHEN v_tx.so_banh > 0 THEN ROUND(v_tx.so_kg * v_banh / v_tx.so_banh, 2) ELSE 0 END;
      v_id := gen_random_uuid();
      INSERT INTO lot_transactions
      SELECT (jsonb_populate_record(NULL::lot_transactions,
        to_jsonb(v_tx) || jsonb_build_object(
          'id', v_id, 'ngan_id', p_new_ngan_id,
          'kien_a', CASE WHEN v_k = 'a' THEN v_banh ELSE 0 END,
          'kien_b', CASE WHEN v_k = 'b' THEN v_banh ELSE 0 END,
          'kien_c', CASE WHEN v_k = 'c' THEN v_banh ELSE 0 END,
          'kien_d', CASE WHEN v_k = 'd' THEN v_banh ELSE 0 END,
          'so_banh', v_banh, 'so_kg', v_kg))).*;
      UPDATE lot_transactions SET
        kien_a = CASE WHEN v_k = 'a' THEN 0 ELSE kien_a END,
        kien_b = CASE WHEN v_k = 'b' THEN 0 ELSE kien_b END,
        kien_c = CASE WHEN v_k = 'c' THEN 0 ELSE kien_c END,
        kien_d = CASE WHEN v_k = 'd' THEN 0 ELSE kien_d END,
        so_banh = so_banh - v_banh, so_kg = so_kg - v_kg
      WHERE id = v_tx.id;
    END IF;
  END LOOP;

  -- Kế hoạch kiện + nhật ký (khi lô có dự đoán)
  SELECT * INTO v_pred FROM lot_prediction_lots
  WHERE factory_id = p_factory_id AND ma_lo = v_lot.ma_lo AND trang_thai <> 'Hủy' LIMIT 1 FOR UPDATE;
  IF FOUND THEN
    v_old_plan := CASE v_k WHEN 'a' THEN v_pred.kien_a_ngan_id WHEN 'b' THEN v_pred.kien_b_ngan_id
                           WHEN 'c' THEN v_pred.kien_c_ngan_id ELSE v_pred.kien_d_ngan_id END;
    UPDATE lot_prediction_lots SET
      kien_a_ngan_id = CASE WHEN v_k = 'a' THEN p_new_ngan_id ELSE kien_a_ngan_id END,
      kien_b_ngan_id = CASE WHEN v_k = 'b' THEN p_new_ngan_id ELSE kien_b_ngan_id END,
      kien_c_ngan_id = CASE WHEN v_k = 'c' THEN p_new_ngan_id ELSE kien_c_ngan_id END,
      kien_d_ngan_id = CASE WHEN v_k = 'd' THEN p_new_ngan_id ELSE kien_d_ngan_id END
    WHERE id = v_pred.id;
    INSERT INTO lot_prediction_ngan_changes (factory_id, prediction_lot_id, ma_lo, kien, old_ngan_id, new_ngan_id, actor_id, nguon)
    VALUES (p_factory_id, v_pred.id, v_lot.ma_lo, upper(v_k), COALESCE(v_old_plan, v_old_ids[1]), p_new_ngan_id, p_actor_id, 'doi_ho');
  END IF;

  PERFORM sync_lot_master_snapshot(v_lot.id);
  PERFORM sync_ngan_production_status(p_new_ngan_id);
  FOR v_id IN SELECT DISTINCT unnest(v_old_ids) LOOP
    PERFORM sync_ngan_production_status(v_id);
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION swap_scanned_kien_tank(UUID, TEXT, TEXT, UUID, UUID, BOOLEAN) FROM PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION swap_scanned_kien_tank(UUID, TEXT, TEXT, UUID, UUID, BOOLEAN) TO service_role;
