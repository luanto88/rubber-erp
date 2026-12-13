-- 2026-12-13 — Định mức KTKT Đợt 5A (tách nguồn NT / TM / GC + chỉ tiêu chung). CHẠY TAY sau 20261270, TRƯỚC deploy. Idempotent.
-- Thiết kế: cung_cap_dl/plan-dinh-muc-mu-nuoc-va-tach-nguon-2026-12-08.md (Phần I mục 4, Phần II 5.1) + bàn giao
-- .claude/plans/ban-giao-f09-hanh-chinh-ai-va-dot5a-2026-12-12.md mục "Đợt 5A" (đã chốt: GC dùng định mức TM).
--   1. inventory_document_lines.ky_hieu_kt (Mã nguồn gốc, trống = NT) + day_chuyen (Mủ tạp | Mủ nước | XLNT | Chung);
--      phiếu X-HO (hoá chất hồ) tự ghi Mủ nước bằng trigger.
--      Movement xuất kho có document_line_id ⇒ đối soát join dòng phiếu, KHÔNG phải sửa RPC ghi sổ.
--   2. tech_norm_export_tags: sửa Mã nguồn gốc / Dây chuyền của 1 dòng xuất ĐÃ GHI SỔ ở tab Đối soát (mirror export_exclusions).
--   3. tech_norm_items.allocation_mode / split_by_csr / unit_conversion_factor (+ seed).
--   4. tech_norm_rows.report_cluster (CV | L_3L_5 | 5S | 10L | TAP) — backfill theo CSR.
--   5. Khung Nháp mới "Định mức KTKT 2026 — tách nguồn" (11 dòng: L/3L/5 · 5S · 10L · CV50 · CV60 × NT/TM + 10,20 NT/TM),
--      GC đi chung dòng TM; số hoá chất theo bảng 4.1. Khung cũ giữ nguyên. Chỉ tạo khi nhà máy đã có khung 2026.

BEGIN;

-- ── 1. Dòng phiếu xuất kho ──
ALTER TABLE inventory_document_lines ADD COLUMN IF NOT EXISTS ky_hieu_kt TEXT NULL;
ALTER TABLE inventory_document_lines ADD COLUMN IF NOT EXISTS day_chuyen TEXT NULL;
ALTER TABLE inventory_document_lines DROP CONSTRAINT IF EXISTS inventory_document_lines_day_chuyen_check;
ALTER TABLE inventory_document_lines ADD CONSTRAINT inventory_document_lines_day_chuyen_check
  CHECK (day_chuyen IS NULL OR day_chuyen IN ('Mủ tạp', 'Mủ nước', 'XLNT', 'Chung'));
COMMENT ON COLUMN inventory_document_lines.ky_hieu_kt IS 'Mã nguồn gốc của dòng xuất (danh mục required_notes): trống = Nông trường (NT), TM… = Thu mua, GC… = Gia công.';
COMMENT ON COLUMN inventory_document_lines.day_chuyen IS 'Dây chuyền dùng vật tư của dòng xuất: Mủ tạp | Mủ nước | XLNT | Chung. NULL = Mủ tạp (mặc định).';

-- Phiếu xuất hoá chất hồ Mủ nước (X-HO-…, RPC latex_tank_issue_chemicals) ⇒ dòng tự ghi dây chuyền Mủ nước (không phải sửa RPC).
CREATE OR REPLACE FUNCTION inventory_line_default_day_chuyen() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.day_chuyen IS NULL AND EXISTS (
    SELECT 1 FROM inventory_documents d WHERE d.id = NEW.document_id AND d.document_code LIKE 'X-HO-%'
  ) THEN
    NEW.day_chuyen := 'Mủ nước';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_inventory_line_default_day_chuyen ON inventory_document_lines;
CREATE TRIGGER trg_inventory_line_default_day_chuyen BEFORE INSERT ON inventory_document_lines
  FOR EACH ROW EXECUTE FUNCTION inventory_line_default_day_chuyen();
UPDATE inventory_document_lines l SET day_chuyen = 'Mủ nước'
FROM inventory_documents d
WHERE d.id = l.document_id AND d.document_code LIKE 'X-HO-%' AND l.day_chuyen IS NULL;

-- ── 2. Sửa Mã nguồn gốc / Dây chuyền cho dòng xuất đã ghi sổ ──
CREATE TABLE IF NOT EXISTS tech_norm_export_tags (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  factory_id   UUID NOT NULL REFERENCES factories(id),
  movement_id  UUID NULL UNIQUE REFERENCES inventory_stock_movements(id) ON DELETE CASCADE,
  legacy_id    TEXT NULL UNIQUE,
  ngay         DATE,
  ky_hieu_kt   TEXT NOT NULL DEFAULT '',
  day_chuyen   TEXT NULL CHECK (day_chuyen IS NULL OR day_chuyen IN ('Mủ tạp', 'Mủ nước', 'XLNT', 'Chung')),
  ly_do        TEXT NOT NULL CHECK (btrim(ly_do) <> ''),
  created_by   UUID REFERENCES auth.users(id) DEFAULT auth.uid(),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((movement_id IS NOT NULL) <> (legacy_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_tech_norm_export_tags_factory_ngay ON tech_norm_export_tags (factory_id, ngay);

CREATE OR REPLACE FUNCTION tech_norm_export_tag_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_mv inventory_stock_movements%ROWTYPE;
  v_ngay DATE;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.ngay IS NOT NULL AND tech_norm_entry_locked(OLD.factory_id, OLD.ngay) THEN
      RAISE EXCEPTION 'NORM_DAY_LOCKED: Ngày % đã nằm trong báo cáo định mức đã ký — không đổi được.', to_char(OLD.ngay, 'DD/MM/YYYY');
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.movement_id IS NOT NULL THEN
    SELECT * INTO v_mv FROM inventory_stock_movements WHERE id = NEW.movement_id;
    IF NOT FOUND OR v_mv.factory_id <> NEW.factory_id THEN
      RAISE EXCEPTION 'Dòng xuất kho không thuộc nhà máy này.';
    END IF;
    IF v_mv.movement_type <> 'export' THEN
      RAISE EXCEPTION 'Chỉ đổi được dòng xuất kho.';
    END IF;
    NEW.ngay := v_mv.movement_date;
  ELSE
    -- legacy_id = inventory_legacy_movements.id (dạng text, khớp "legacy:<id>" ở đối soát).
    SELECT lm.ngay INTO v_ngay FROM inventory_legacy_movements lm
      WHERE lm.id::text = NEW.legacy_id AND lm.factory_id = NEW.factory_id AND lm.movement_type = 'export' LIMIT 1;
    IF NOT FOUND THEN RAISE EXCEPTION 'Không tìm thấy dòng xuất kho cũ.'; END IF;
    NEW.ngay := v_ngay;
  END IF;
  IF tech_norm_entry_locked(NEW.factory_id, NEW.ngay) THEN
    RAISE EXCEPTION 'NORM_DAY_LOCKED: Ngày % đã nằm trong báo cáo định mức đã ký — không đổi được.', to_char(NEW.ngay, 'DD/MM/YYYY');
  END IF;
  NEW.ky_hieu_kt := upper(btrim(coalesce(NEW.ky_hieu_kt, '')));
  NEW.ly_do := btrim(NEW.ly_do);
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_tech_norm_export_tag_guard ON tech_norm_export_tags;
CREATE TRIGGER trg_tech_norm_export_tag_guard BEFORE INSERT OR UPDATE OR DELETE ON tech_norm_export_tags
  FOR EACH ROW EXECUTE FUNCTION tech_norm_export_tag_guard();

ALTER TABLE tech_norm_export_tags ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tech_norm_export_tags_select ON tech_norm_export_tags;
CREATE POLICY tech_norm_export_tags_select ON tech_norm_export_tags FOR SELECT TO authenticated
  USING (factory_id = current_profile_factory_id() AND current_profile_has_permission('norms.view'));
DROP POLICY IF EXISTS tech_norm_export_tags_insert ON tech_norm_export_tags;
CREATE POLICY tech_norm_export_tags_insert ON tech_norm_export_tags FOR INSERT TO authenticated
  WITH CHECK (factory_id = current_profile_factory_id() AND current_profile_has_permission('norms.report'));
DROP POLICY IF EXISTS tech_norm_export_tags_update ON tech_norm_export_tags;
CREATE POLICY tech_norm_export_tags_update ON tech_norm_export_tags FOR UPDATE TO authenticated
  USING (factory_id = current_profile_factory_id() AND current_profile_has_permission('norms.report'))
  WITH CHECK (factory_id = current_profile_factory_id());
DROP POLICY IF EXISTS tech_norm_export_tags_delete ON tech_norm_export_tags;
CREATE POLICY tech_norm_export_tags_delete ON tech_norm_export_tags FOR DELETE TO authenticated
  USING (factory_id = current_profile_factory_id() AND current_profile_has_permission('norms.report'));

-- ── 3. Chế độ hạch toán chỉ tiêu ──
ALTER TABLE tech_norm_items ADD COLUMN IF NOT EXISTS allocation_mode TEXT NOT NULL DEFAULT 'theo_phieu_xuat';
ALTER TABLE tech_norm_items DROP CONSTRAINT IF EXISTS tech_norm_items_allocation_mode_check;
ALTER TABLE tech_norm_items ADD CONSTRAINT tech_norm_items_allocation_mode_check
  CHECK (allocation_mode IN ('chung', 'theo_phieu_xuat', 'theo_ho_mu_nuoc', 'phan_bo_dinh_muc'));
ALTER TABLE tech_norm_items ADD COLUMN IF NOT EXISTS split_by_csr BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE tech_norm_items ADD COLUMN IF NOT EXISTS unit_conversion_factor NUMERIC(12,6) NOT NULL DEFAULT 1;
ALTER TABLE tech_norm_items DROP CONSTRAINT IF EXISTS tech_norm_items_unit_conversion_factor_check;
ALTER TABLE tech_norm_items ADD CONSTRAINT tech_norm_items_unit_conversion_factor_check CHECK (unit_conversion_factor > 0);
COMMENT ON COLUMN tech_norm_items.allocation_mode IS
  'chung = không tách nguồn (điện, nước, XLNT, xe nâng); theo_phieu_xuat = theo Mã nguồn gốc dòng xuất; theo_ho_mu_nuoc = hoá chất hồ Mủ nước; phan_bo_dinh_muc = chia theo định mức (Dầu CS, Sút).';

-- Seed lần đầu (chỉ đổi chỉ tiêu còn mặc định).
UPDATE tech_norm_items SET allocation_mode = 'chung'
WHERE allocation_mode = 'theo_phieu_xuat'
  AND (code IN ('DIEN', 'NUOC', 'DIEN_XLNT', 'PAC', 'POLYA', 'POLYCA', 'VOI', 'VI_SINH', 'XE_NANG') OR actual_source = 'dong_ho');
UPDATE tech_norm_items SET allocation_mode = 'theo_ho_mu_nuoc'
WHERE allocation_mode = 'theo_phieu_xuat' AND code IN ('FORMIC', 'NH3', 'HAS', 'LP152', 'META');
UPDATE tech_norm_items SET allocation_mode = 'phan_bo_dinh_muc'
WHERE allocation_mode = 'theo_phieu_xuat' AND code IN ('DAU_CS', 'SUT');
UPDATE tech_norm_items SET split_by_csr = true WHERE code = 'LP152' AND split_by_csr = false;

-- ── 4. Cụm báo cáo của dòng định mức ──
ALTER TABLE tech_norm_rows ADD COLUMN IF NOT EXISTS report_cluster TEXT NULL;
ALTER TABLE tech_norm_rows DROP CONSTRAINT IF EXISTS tech_norm_rows_report_cluster_check;
ALTER TABLE tech_norm_rows ADD CONSTRAINT tech_norm_rows_report_cluster_check
  CHECK (report_cluster IS NULL OR report_cluster IN ('CV', 'L_3L_5', '5S', '10L', 'TAP'));

CREATE OR REPLACE FUNCTION tech_norm_cluster_of(p_day_chuyen TEXT, p_csr TEXT[]) RETURNS TEXT
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN p_day_chuyen = 'Mủ tạp' THEN 'TAP'
    WHEN EXISTS (SELECT 1 FROM unnest(p_csr) c WHERE regexp_replace(upper(c), '^(CSR|SVR)', '') LIKE 'CV%') THEN 'CV'
    WHEN EXISTS (SELECT 1 FROM unnest(p_csr) c WHERE regexp_replace(upper(c), '^(CSR|SVR)', '') = '10L') THEN '10L'
    WHEN EXISTS (SELECT 1 FROM unnest(p_csr) c WHERE regexp_replace(upper(c), '^(CSR|SVR)', '') = '5S') THEN '5S'
    ELSE 'L_3L_5'
  END
$$;

-- Bảng con chỉ sửa khi khung Nháp (trigger) ⇒ tắt tạm trigger để backfill cột mô tả này cho mọi khung.
ALTER TABLE tech_norm_rows DISABLE TRIGGER USER;
UPDATE tech_norm_rows SET report_cluster = tech_norm_cluster_of(day_chuyen, csr_codes) WHERE report_cluster IS NULL;
ALTER TABLE tech_norm_rows ENABLE TRIGGER USER;

-- ── 5. Khung Nháp "tách nguồn" 11 dòng ──
DO $$
DECLARE
  f RECORD;
  v_src UUID;
  v_new UUID;
  p TEXT;
  r RECORD;
  v_tpl UUID;
  v_row UUID;
BEGIN
  FOR f IN SELECT DISTINCT factory_id FROM tech_norm_versions WHERE nam = 2026 LOOP
    IF EXISTS (SELECT 1 FROM tech_norm_versions WHERE factory_id = f.factory_id AND code = 'DM2026-TACH-NGUON') THEN
      CONTINUE;
    END IF;
    SELECT id INTO v_src FROM tech_norm_versions
      WHERE factory_id = f.factory_id AND nam = 2026
      ORDER BY (status <> 'draft') DESC, effective_from DESC, created_at DESC LIMIT 1;
    v_new := tech_norm_copy_version(v_src, 'DM2026-TACH-NGUON', 'Định mức KTKT 2026 — tách nguồn NT/TM/GC', 2026, DATE '2026-01-01', NULL);

    SELECT coalesce(substring(upper(c) from '^(CSR|SVR)'), 'CSR') INTO p
      FROM tech_norm_rows tr, unnest(tr.csr_codes) c WHERE tr.version_id = v_new LIMIT 1;
    p := coalesce(p, 'CSR');

    -- GC dùng định mức TM: dòng NT chỉ còn cong_ty, dòng TM nhận thêm gia_cong (đổi NT trước để không trùng).
    UPDATE tech_norm_rows SET nguon_codes = ARRAY['cong_ty']
      WHERE version_id = v_new AND nguon_codes @> ARRAY['cong_ty'];
    UPDATE tech_norm_rows SET nguon_codes = ARRAY['thu_mua', 'gia_cong']
      WHERE version_id = v_new AND nguon_codes @> ARRAY['thu_mua'];
    UPDATE tech_norm_rows SET report_cluster = tech_norm_cluster_of(day_chuyen, csr_codes) WHERE version_id = v_new;

    -- Thêm dòng 5S và 10L (chép mọi ô của dòng L, 3L, 5 cùng nguồn, giữ khoá gộp ô dùng chung).
    FOR r IN SELECT * FROM (VALUES
      ('5S', '5S NT', ARRAY['cong_ty'], 15), ('5S', '5S TM', ARRAY['thu_mua','gia_cong'], 16),
      ('10L', '10L NT', ARRAY['cong_ty'], 17), ('10L', '10L TM', ARRAY['thu_mua','gia_cong'], 18)
    ) AS x(cl, lbl, ng, ord) LOOP
      SELECT id INTO v_tpl FROM tech_norm_rows
        WHERE version_id = v_new AND report_cluster = 'L_3L_5' AND nguon_codes = r.ng LIMIT 1;
      IF v_tpl IS NULL THEN CONTINUE; END IF;
      INSERT INTO tech_norm_rows (factory_id, version_id, day_chuyen, csr_codes, nguon_codes, label, sort_order, report_cluster)
      VALUES (f.factory_id, v_new, 'Mủ nước', ARRAY[p || r.cl], r.ng, r.lbl, r.ord, r.cl)
      RETURNING id INTO v_row;
      INSERT INTO tech_norm_matrix_values (factory_id, version_id, item_id, row_id, value, merge_key, note)
      SELECT factory_id, version_id, item_id, v_row, value, merge_key, note
      FROM tech_norm_matrix_values WHERE version_id = v_new AND row_id = v_tpl;
    END LOOP;

    -- Số hoá chất theo bảng 4.1 (thiếu = bỏ ô). Chỉ các chỉ tiêu hoá chất, không đụng vật tư / điện nước.
    DELETE FROM tech_norm_matrix_values v USING tech_norm_items i, tech_norm_rows tr
      WHERE v.version_id = v_new AND v.item_id = i.id AND v.row_id = tr.id
        AND i.code IN ('DAU_CS', 'FORMIC', 'NH3', 'HAS', 'LP152', 'META', 'SUT');
    INSERT INTO tech_norm_matrix_values (factory_id, version_id, item_id, row_id, value)
    SELECT f.factory_id, v_new, i.id, tr.id, s.val
    FROM tech_norm_rows tr
    JOIN (VALUES
      ('L_3L_5','nt','DAU_CS',0.2),('L_3L_5','nt','FORMIC',5.2),('L_3L_5','nt','NH3',6.3),('L_3L_5','nt','META',0.11),('L_3L_5','nt','SUT',0.12),
      ('L_3L_5','tm','DAU_CS',0.2),('L_3L_5','tm','FORMIC',7.8),('L_3L_5','tm','NH3',0.4),('L_3L_5','tm','META',0.11),('L_3L_5','tm','SUT',0.12),
      ('5S','nt','DAU_CS',0.2),('5S','nt','FORMIC',5.2),('5S','nt','NH3',6.3),('5S','nt','META',0.11),('5S','nt','SUT',0.12),
      ('5S','tm','DAU_CS',0.2),('5S','tm','FORMIC',7.8),('5S','tm','NH3',0.4),('5S','tm','META',0.11),('5S','tm','SUT',0.12),
      ('10L','nt','DAU_CS',0.2),('10L','nt','META',0.11),('10L','nt','SUT',0.12),
      ('10L','tm','DAU_CS',0.2),('10L','tm','META',0.11),('10L','tm','SUT',0.12),
      ('CV50','nt','DAU_CS',0.2),('CV50','nt','FORMIC',6.0),('CV50','nt','NH3',9.5),('CV50','nt','HAS',1.5),('CV50','nt','LP152',0.18),('CV50','nt','META',0.10),('CV50','nt','SUT',0.12),
      ('CV50','tm','DAU_CS',0.2),('CV50','tm','FORMIC',8.2),('CV50','tm','NH3',0.6),('CV50','tm','HAS',1.5),('CV50','tm','LP152',0.18),('CV50','tm','META',0.10),('CV50','tm','SUT',0.12),
      ('CV60','nt','DAU_CS',0.2),('CV60','nt','FORMIC',6.0),('CV60','nt','NH3',9.5),('CV60','nt','HAS',1.5),('CV60','nt','LP152',0.10),('CV60','nt','META',0.10),('CV60','nt','SUT',0.12),
      ('CV60','tm','DAU_CS',0.2),('CV60','tm','FORMIC',8.2),('CV60','tm','NH3',0.6),('CV60','tm','HAS',1.5),('CV60','tm','LP152',0.10),('CV60','tm','META',0.10),('CV60','tm','SUT',0.12),
      ('TAP','nt','DAU_CS',0.3),('TAP','nt','SUT',0.10),
      ('TAP','tm','DAU_CS',0.3),('TAP','tm','SUT',0.10)
    ) AS s(kind, grp, code, val)
      ON s.grp = CASE WHEN tr.nguon_codes @> ARRAY['thu_mua'] THEN 'tm' ELSE 'nt' END
     AND s.kind = CASE
           WHEN tr.report_cluster = 'CV' AND EXISTS (SELECT 1 FROM unnest(tr.csr_codes) c WHERE upper(c) LIKE '%CV50') THEN 'CV50'
           WHEN tr.report_cluster = 'CV' THEN 'CV60'
           ELSE tr.report_cluster END
    JOIN tech_norm_items i ON i.factory_id = f.factory_id AND i.code = s.code
    WHERE tr.version_id = v_new;
  END LOOP;
END $$;

COMMIT;
