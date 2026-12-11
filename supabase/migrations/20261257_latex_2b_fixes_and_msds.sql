-- 2026-12-11 — Sửa sau test Bước 2B:
-- 1) Đính chính mã hóa chất ổn định độ nhớt là PR0015 (không phải PR005); LP152 và PR0015 là 2 mã riêng (gắn PR0015 mặc định, LP152 vào mã thay thế nếu có)
-- 2) Bổ sung trường Số CAS (cas_no) và file MSDS (msds_url, msds_file_name) không bắt buộc cho danh mục vật tư/hóa chất (inventory_items)
-- 3) Bổ sung keeper_user_id cho danh mục kho (inventory_warehouses) để gắn thủ kho theo danh sách nhân sự thực.
-- Chạy tay trên Supabase SQL Editor SAU 20261256, TRƯỚC deploy. Idempotent.

-- 1. CAS + MSDS cho inventory_items
ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS cas_no TEXT NULL;
ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS msds_url TEXT NULL;
ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS msds_file_name TEXT NULL;

-- 2. Thủ kho theo tài khoản/nhân sự thực cho inventory_warehouses
ALTER TABLE inventory_warehouses ADD COLUMN IF NOT EXISTS keeper_user_id UUID NULL;

-- 4. Mặc định C% cấp xe trên Điều xe là 5% khi ô C% bỏ trống (vd 30 lít @ 5% ⇒ 15 lít 10%)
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
      * COALESCE(NULLIF(replace(btrim(COALESCE(r->>'nh3_c_pct', '')), ',', '.'), '')::numeric, 5)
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

-- 3. Đính chính khe ổn định độ nhớt: PR0015 (mặc định) & LP152 (mã thay thế riêng)
DO $$
DECLARE
  f        RECORD;
  v_pr0015 UUID;
  v_lp152  UUID;
  v_pr005  UUID;
  v_slot   RECORD;
  v_alts   UUID[];
BEGIN
  FOR f IN SELECT id FROM factories LOOP
    SELECT id INTO v_pr0015 FROM inventory_items WHERE factory_id = f.id AND upper(btrim(code)) = 'PR0015' LIMIT 1;
    SELECT id INTO v_lp152  FROM inventory_items WHERE factory_id = f.id AND upper(btrim(code)) = 'LP152'  LIMIT 1;
    SELECT id INTO v_pr005  FROM inventory_items WHERE factory_id = f.id AND upper(btrim(code)) = 'PR005'  LIMIT 1;

    SELECT * INTO v_slot FROM latex_chemical_slots WHERE factory_id = f.id AND slot_code = 'lp152' LIMIT 1;
    IF NOT FOUND THEN CONTINUE; END IF;

    v_alts := COALESCE(v_slot.alt_item_ids, '{}'::uuid[]);
    IF v_lp152 IS NOT NULL AND v_lp152 IS DISTINCT FROM v_pr0015 AND NOT (v_lp152 = ANY(v_alts)) THEN
      v_alts := array_append(v_alts, v_lp152);
    END IF;

    UPDATE latex_chemical_slots SET
      label = CASE WHEN label = 'LP152 / PR005' THEN 'Ổn định độ nhớt' ELSE label END,
      default_item_id = CASE
        WHEN v_pr0015 IS NOT NULL AND (default_item_id IS NULL OR default_item_id = v_pr005) THEN v_pr0015
        ELSE default_item_id
      END,
      alt_item_ids = v_alts,
      updated_at = now()
    WHERE id = v_slot.id;
  END LOOP;
END $$;
