-- 2026-12-13 — Sửa sau test F09 / Hành chính. CHẠY TAY TRƯỚC deploy (sau 20261269). Idempotent.
--   1. attendance_save_section (CHÉP TỪ 20261269): phân công "Hành chính" nhận giờ người dùng sửa (gio_bd / gio_kt), thiếu / sai
--      ⇒ giờ cố định của việc. ⚠️ Mọi CREATE OR REPLACE attendance_save_section về sau CHÉP TỪ FILE NÀY.
--   2. submit_confirm_draft_batch (CHÉP TỪ 20261267): hồ Mủ nước trần 105% quy khô (trước 100%).
--   3. create_lot_prediction_batch (CHÉP TỪ 20261267): dự đoán hồ Mủ nước tối đa 105% QK.
--      ⚠️ Mọi CREATE OR REPLACE submit_confirm_draft_batch / create_lot_prediction_batch về sau CHÉP TỪ FILE NÀY.

-- ── 1. attendance_save_section ──
create or replace function public.attendance_save_section(p_section_id uuid, p_header jsonb, p_lines jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_sec record;
  v_line jsonb;
  v_staff record;
  v_staff_id uuid;
  v_jobs uuid[];
  v_diem text;
  v_vang text;
  v_xep text;
  v_ly_do_id uuid;
  v_ly_do text;
  v_thay_id uuid;
  v_thay_ten text;
  v_count int := 0;
  v_vt jsonb;
  v_kv record;
  v_pid uuid;
  v_gid uuid;
  v_truong uuid;
  v_khung_mode text;
  v_old_by_id jsonb;
  v_line_id uuid;
  v_giao timestamptz;
  v_bd text;
  v_kt text;
  v_unit record;
  v_is_admin boolean := public.current_profile_is_admin();
  v_is_to boolean;
  v_create_all boolean;
  v_my_cas text[];
  v_ca_valid text[];
  v_ca text;
  v_old public.attendance_sheet_lines%rowtype;
  v_owner uuid;
  v_gui timestamptz;
  v_gui_boi uuid;
  v_chot boolean;
  v_incoming_ids uuid[] := '{}';
  v_vehicle uuid;
  v_dup text;
  v_had_lines boolean := false;
  v_fixed_n int;
  v_jobs_n int;
  v_fixed_bd text;
  v_fixed_kt text;
begin
  if v_uid is null then raise exception 'Chưa đăng nhập.'; end if;
  select * into v_sec from public.attendance_lock_section_for_edit(p_section_id);
  if jsonb_typeof(coalesce(p_lines, '[]'::jsonb)) <> 'array' then raise exception 'Dữ liệu dòng không hợp lệ.'; end if;
  if jsonb_array_length(coalesce(p_lines, '[]'::jsonb)) > 300 then raise exception 'Tối đa 300 người mỗi phiếu.'; end if;

  select sec.ca, sec.truc_ca_user_id, u.khung_mac_dinh, coalesce(u.loai, 'ca') as loai, coalesce(u.phan_ca, false) as phan_ca
    into v_unit
    from public.attendance_sheet_sections sec
    left join public.attendance_units u on u.factory_id = sec.factory_id and u.code = sec.ca
    where sec.id = p_section_id;
  v_khung_mode := v_unit.khung_mac_dinh;
  v_is_to := v_unit.loai = 'to';
  v_create_all := not v_is_to or v_is_admin
               or public.attendance_can_edit_any_section()
               or v_unit.truc_ca_user_id = v_uid
               or public.attendance_assigned_to(v_sec.factory_id, v_unit.ca);
  v_my_cas := public.attendance_my_ca_codes(v_sec.factory_id);
  if v_unit.phan_ca then
    select coalesce(array_agg(u.code), '{}') || array['CA_NGAY', 'HANH_CHINH'] into v_ca_valid
      from public.attendance_units u where u.factory_id = v_sec.factory_id and u.loai = 'ca' and u.is_active;
  end if;

  update public.attendance_sheet_sections set
    ghi_chu = nullif(btrim(coalesce(p_header ->> 'ghi_chu', '')), '')
  where id = p_section_id;

  if jsonb_typeof(p_header -> 'vi_tri') = 'object' and v_create_all then
    v_vt := '{}'::jsonb;
    for v_kv in select key, value from jsonb_each(p_header -> 'vi_tri') loop
      if v_kv.key not in ('truong', 'pho') then raise exception 'Vị trí không hợp lệ (%).', v_kv.key; end if;
      if jsonb_typeof(v_kv.value) <> 'object' then continue; end if;
      v_pid := nullif(v_kv.value ->> 'staff_id', '')::uuid;
      v_gid := nullif(v_kv.value ->> 'goc_staff_id', '')::uuid;
      if v_pid is not null and not exists (select 1 from public.maintenance_staff ms where ms.id = v_pid and ms.factory_id = v_sec.factory_id) then
        raise exception 'Người giữ vị trí không thuộc nhà máy.';
      end if;
      if v_gid is not null and not exists (select 1 from public.maintenance_staff ms where ms.id = v_gid and ms.factory_id = v_sec.factory_id) then
        raise exception 'Người mặc định của vị trí không thuộc nhà máy.';
      end if;
      v_vt := v_vt || jsonb_build_object(v_kv.key, jsonb_build_object('staff_id', v_pid, 'goc_staff_id', v_gid));
    end loop;
    v_truong := nullif(v_vt -> 'truong' ->> 'staff_id', '')::uuid;
    update public.attendance_sheet_sections set
      vi_tri = v_vt,
      to_truong_staff_id = v_truong,
      to_pho_staff_id = nullif(v_vt -> 'pho' ->> 'staff_id', '')::uuid,
      ca_truong_ten = coalesce((select ms.ten from public.maintenance_staff ms where ms.id = v_truong), ca_truong_ten)
    where id = p_section_id;
  end if;

  drop table if exists _att_old_lines;
  create temp table _att_old_lines on commit drop as
    select * from public.attendance_sheet_lines where section_id = p_section_id;
  select exists (select 1 from _att_old_lines) into v_had_lines;
  select coalesce(jsonb_object_agg(l.id::text, l.giao_luc) filter (where l.giao_luc is not null), '{}'::jsonb)
    into v_old_by_id from _att_old_lines l;

  delete from public.attendance_sheet_lines where section_id = p_section_id;

  for v_line in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    v_staff_id := nullif(v_line ->> 'staff_id', '')::uuid;
    if v_staff_id is null then continue; end if;
    select ms.id, ms.ten, ms.ngay_vao_lam, ms.ngay_nghi_viec into v_staff
      from public.maintenance_staff ms where ms.id = v_staff_id and ms.factory_id = v_sec.factory_id;
    if not found then raise exception 'Nhân sự không thuộc nhà máy.'; end if;

    v_line_id := coalesce(nullif(v_line ->> 'id', '')::uuid, gen_random_uuid());
    v_old := null;
    select o.* into v_old from _att_old_lines o where o.id = v_line_id;

    select coalesce(array_agg(distinct x::uuid), '{}') into v_jobs
      from jsonb_array_elements_text(case when jsonb_typeof(v_line -> 'cong_viec_ids') = 'array' then v_line -> 'cong_viec_ids' else '[]'::jsonb end) x;
    v_vehicle := nullif(v_line ->> 'vehicle_id', '')::uuid;

    v_ca := null;
    if v_unit.phan_ca then
      v_ca := nullif(btrim(coalesce(v_line ->> 'ca_phan_cong', '')), '');
      if v_ca is not null and not (v_ca = any(v_ca_valid)) then raise exception 'Ca của % không hợp lệ (%).', v_staff.ten, v_ca; end if;
    end if;

    v_owner := coalesce(v_old.lap_boi, v_uid);
    v_gui := v_old.gui_luc;
    v_gui_boi := v_old.gui_boi;
    v_chot := coalesce(v_old.chot_ca, false);
    if v_is_to then
      if v_old.id is not null and not public.attendance_line_editable(
           v_old.lap_boi, v_old.gui_luc, v_old.chot_ca, v_old.ca_phan_cong, v_uid, v_my_cas, v_is_admin, v_sec.trang_thai, v_unit.phan_ca) then
        continue;
      end if;
      if v_unit.phan_ca and v_ca is not null and v_ca <> 'HANH_CHINH' and not v_create_all
         and (v_old.id is null or coalesce(v_old.ca_phan_cong, '') <> v_ca) and not (v_ca = any(v_my_cas)) then
        raise exception 'Bạn chỉ phân công được cho ca mình (%) — chọn đúng ca cho %.', array_to_string(v_my_cas, ', '), v_staff.ten;
      end if;
    end if;

    if (v_staff.ngay_vao_lam is not null and v_sec.ngay < v_staff.ngay_vao_lam)
       or (v_staff.ngay_nghi_viec is not null and v_sec.ngay > v_staff.ngay_nghi_viec) then
      raise exception '% không làm việc ngày % (ngoài khoảng ngày vào làm – nghỉ việc).', v_staff.ten, to_char(v_sec.ngay, 'DD/MM/YYYY');
    end if;

    v_bd := null; v_kt := null;
    -- 2026-12-12: việc GIỜ CỐ ĐỊNH (vd "Bảo dưỡng máy móc định kỳ" 07:30–17:00) ở tổ phân ca ⇒ dòng ca 'HANH_CHINH' riêng,
    -- giờ làm lấy theo việc. Cùng người vẫn được giao thêm Ca A/B/C (chỉ chặn trùng HANH_CHINH và Cả ngày — xem dưới).
    if v_unit.phan_ca and cardinality(v_jobs) > 0 then
      select count(*) filter (where j.gio_co_dinh_bd is not null and j.gio_co_dinh_kt is not null), count(*),
             min(j.gio_co_dinh_bd), max(j.gio_co_dinh_kt)
        into v_fixed_n, v_jobs_n, v_fixed_bd, v_fixed_kt
        from public.attendance_job_types j where j.id = any(v_jobs);
      if v_fixed_n > 0 and (v_ca is distinct from 'HANH_CHINH' or v_fixed_n < v_jobs_n) then
        raise exception 'Việc giờ cố định của % phải là phân công "Hành chính" riêng (không chung với việc theo ca).', v_staff.ten;
      end if;
      if v_ca = 'HANH_CHINH' and v_fixed_n = 0 then
        raise exception 'Phân công "Hành chính" của % chỉ nhận việc có giờ cố định.', v_staff.ten;
      end if;
      if v_ca = 'HANH_CHINH' then
        -- 2026-12-13: giờ Hành chính SỬA ĐƯỢC (mặc định giờ cố định của việc); nhập sai / thiếu ⇒ giờ cố định.
        v_bd := nullif(btrim(coalesce(v_line ->> 'gio_bd', '')), '');
        v_kt := nullif(btrim(coalesce(v_line ->> 'gio_kt', '')), '');
        if v_bd is null or v_bd !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then v_bd := v_fixed_bd; end if;
        if v_kt is null or v_kt !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then v_kt := v_fixed_kt; end if;
      end if;
    end if;
    if v_bd is null and v_khung_mode is not null and cardinality(v_jobs) > 0 then
      v_bd := nullif(btrim(coalesce(v_line ->> 'gio_bd', '')), '');
      v_kt := nullif(btrim(coalesce(v_line ->> 'gio_kt', '')), '');
      if (v_bd is not null and v_bd !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
         or (v_kt is not null and v_kt !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$') then
        raise exception 'Giờ làm của % phải dạng HH:MM.', v_staff.ten;
      end if;
    end if;

    v_diem := coalesce(nullif(v_line ->> 'diem_danh', ''), 'co');
    if v_diem not in ('co', 'vang') then raise exception 'Điểm danh không hợp lệ (%).', v_staff.ten; end if;
    v_thay_id := null; v_thay_ten := null; v_vang := null; v_ly_do_id := null; v_ly_do := null; v_xep := null;
    if v_diem = 'co' then
      v_xep := coalesce(nullif(v_line ->> 'xep_loai', ''), 'A');
      if v_xep not in ('A', 'B') then raise exception 'Xếp loại chỉ A hoặc B (%).', v_staff.ten; end if;
    else
      v_vang := nullif(v_line ->> 'vang_loai', '');
      if v_vang is not null and v_vang not in ('co_phep', 'khong_phep') then raise exception 'Loại vắng không hợp lệ (%).', v_staff.ten; end if;
      v_thay_id := nullif(v_line ->> 'thay_the_staff_id', '')::uuid;
      v_thay_ten := nullif(btrim(coalesce(v_line ->> 'thay_the_ten', '')), '');
      if v_thay_id is not null then
        v_thay_ten := null;
        if v_thay_id = v_staff_id then raise exception '% không thể tự thay cho chính mình.', v_staff.ten; end if;
        if not exists (select 1 from public.maintenance_staff ms where ms.id = v_thay_id and ms.factory_id = v_sec.factory_id) then
          raise exception 'Người thay của % không thuộc nhà máy.', v_staff.ten;
        end if;
      end if;
      if v_vang = 'khong_phep' then
        v_ly_do_id := nullif(v_line ->> 'ly_do_id', '')::uuid;
        v_ly_do := nullif(btrim(coalesce(v_line ->> 'ly_do', '')), '');
        if v_ly_do_id is not null then
          select r.ten into v_ly_do from public.attendance_absence_reasons r where r.id = v_ly_do_id and r.factory_id = v_sec.factory_id;
        end if;
        if v_ly_do is null then raise exception '% vắng không phép — bắt buộc chọn lý do.', v_staff.ten; end if;
      end if;
    end if;

    if v_old.id is not null and v_gui is not null and (
         v_old.staff_id <> v_staff_id
         or coalesce(v_old.ca_phan_cong, '') <> coalesce(v_ca, '')
         or coalesce(v_old.vehicle_id::text, '') <> coalesce(v_vehicle::text, '')
         or not (v_old.cong_viec_ids @> v_jobs and v_jobs @> v_old.cong_viec_ids)
         or coalesce(v_old.xep_loai, '') <> coalesce(v_xep, '')
         or v_old.diem_danh <> v_diem
         or coalesce(v_old.vang_loai, '') <> coalesce(v_vang, '')
         or coalesce(v_old.ly_do, '') <> coalesce(v_ly_do, '')
         or coalesce(v_old.thay_the_staff_id::text, '') <> coalesce(v_thay_id::text, '')
         or coalesce(v_old.thay_the_ten, '') <> coalesce(v_thay_ten, '')
         or coalesce(v_old.gio_bd, '') <> coalesce(v_bd, '')
         or coalesce(v_old.gio_kt, '') <> coalesce(v_kt, '')) then
      v_gui := null; v_gui_boi := null; v_chot := false;
    end if;

    v_giao := null;
    if cardinality(v_jobs) > 0 then
      v_giao := coalesce((v_old_by_id ->> v_line_id::text)::timestamptz, now());
    end if;

    insert into public.attendance_sheet_lines (id, section_id, sheet_id, factory_id, stt, staff_id, cong_viec_id, cong_viec_ids,
      vehicle_id, xep_loai, diem_danh, vang_loai, ly_do_id, ly_do, thay_the_staff_id, thay_the_ten, ghi_chu, la_them_ngoai,
      giao_luc, gio_bd, gio_kt, ca_phan_cong, gui_luc, lap_boi, gui_boi, chot_ca)
    values (
      v_line_id, p_section_id, v_sec.sheet_id, v_sec.factory_id,
      coalesce((v_line ->> 'stt')::int, v_count + 1), v_staff_id, v_jobs[1], v_jobs,
      v_vehicle, v_xep, v_diem, v_vang, v_ly_do_id, v_ly_do, v_thay_id, v_thay_ten,
      nullif(btrim(coalesce(v_line ->> 'ghi_chu', '')), ''),
      coalesce((v_line ->> 'la_them_ngoai')::boolean, false),
      v_giao, v_bd, v_kt, v_ca, v_gui, v_owner, v_gui_boi, v_chot);
    v_incoming_ids := v_incoming_ids || v_line_id;
    v_count := v_count + 1;
  end loop;

  if v_is_to then
    insert into public.attendance_sheet_lines
    select o.* from _att_old_lines o
    where not exists (select 1 from public.attendance_sheet_lines n where n.id = o.id)
      and not public.attendance_line_editable(o.lap_boi, o.gui_luc, o.chot_ca, o.ca_phan_cong, v_uid, v_my_cas, v_is_admin, v_sec.trang_thai, v_unit.phan_ca);
  end if;

  select string_agg(distinct ms.ten, ', ') into v_dup
    from (
      select l.staff_id from public.attendance_sheet_lines l
      where l.section_id = p_section_id
      group by l.staff_id,
        case when not v_is_to then '' when v_unit.phan_ca then coalesce(l.ca_phan_cong, '') else coalesce(l.lap_boi::text, '') end
      having count(*) > 1
    ) d join public.maintenance_staff ms on ms.id = d.staff_id;
  if v_dup is not null then
    raise exception '% có 2 phân công trùng (%).', v_dup,
      case when not v_is_to then 'cùng phiếu' when v_unit.phan_ca then 'cùng ca' else 'cùng người giao' end;
  end if;

  if v_unit.phan_ca then
    select string_agg(distinct ms.ten, ', ') into v_dup
      from public.attendance_sheet_lines a join public.maintenance_staff ms on ms.id = a.staff_id
      where a.section_id = p_section_id and a.ca_phan_cong = 'CA_NGAY'
        and exists (select 1 from public.attendance_sheet_lines b where b.section_id = p_section_id
                      and b.staff_id = a.staff_id and coalesce(b.ca_phan_cong, '') <> 'CA_NGAY');
    if v_dup is not null then raise exception '% đã làm cả ngày — không phân thêm ca khác.', v_dup; end if;
  end if;

  -- Lần lưu ĐẦU TIÊN có dòng (từ 0 → ≥1 dòng) ⇒ cập nhật người thực chấm & giờ bắt đầu thật.
  if not v_had_lines and exists (select 1 from public.attendance_sheet_lines l where l.section_id = p_section_id) then
    update public.attendance_sheet_sections
      set truc_ca_user_id = v_uid,
          truc_ca_staff_id = (select ms.id from public.maintenance_staff ms where ms.profile_id = v_uid and ms.factory_id = v_sec.factory_id limit 1),
          bat_dau_luc = now()
      where id = p_section_id;
  end if;

  -- Phiếu tổ đang "Đã gửi" mà có dòng chưa gửi ⇒ về "Đang lập" + xoá gui_luc cũ (tránh hiện giờ gửi giả).
  if v_is_to and v_sec.trang_thai = 'da_gui' and exists (
       select 1 from public.attendance_sheet_lines l where l.section_id = p_section_id and l.gui_luc is null
         and (l.diem_danh = 'vang' or coalesce(array_length(l.cong_viec_ids, 1), 0) > 0)) then
    update public.attendance_sheet_sections
      set trang_thai = 'dang_lam', gui_luc = null, gui_boi = null
      where id = p_section_id;
    perform public.attendance_recompute_sheet(v_sec.sheet_id);
  end if;
  return v_count;
end $$;

revoke all on function public.attendance_save_section(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.attendance_save_section(uuid, jsonb, jsonb) to authenticated;

-- ── 2. submit_confirm_draft_batch (chép 20261267 + trần hồ 105%) ────────────
CREATE OR REPLACE FUNCTION public.submit_confirm_draft_batch(
  p_draft_ids  UUID[],
  p_user_id    UUID,
  p_recomputed JSONB
) RETURNS TABLE (
  draft_id    UUID,
  lot_id      UUID,
  ma_lo       TEXT,
  kien        TEXT,
  so_kg       NUMERIC,
  ngan_doi_tu UUID
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_draft                 RECORD;
  v_match                 TEXT[];
  v_num                   INTEGER;
  v_suffix                TEXT;
  v_year                  TEXT;
  v_lot_id                UUID;
  v_lot_status            TEXT;
  v_lot_csr               TEXT;
  v_lot_banh              NUMERIC;
  v_lot_boc               TEXT;
  v_lot_ghi_chu_quet      TEXT;
  v_max_per_kien          INTEGER;
  v_so_kg                 NUMERIC;
  v_existing_banh         NUMERIC;
  v_existing_banh_on_ngan NUMERIC;
  v_ngan_tong_kho         NUMERIC;
  v_ngan_trang_thai       TEXT;
  v_ngan_ma               TEXT;
  v_ngan_la_ho            BOOLEAN;
  v_existing_real_kg      NUMERIC;
  v_cap_kg                NUMERIC;
  v_existing_boc          TEXT;
  v_existing_pallet       TEXT[];
  v_touched_lots          UUID[] := '{}';
  v_dup_count             INTEGER;
  v_actor_role            TEXT;
  v_touched_ngans         UUID[] := '{}';
  v_ngan_id               UUID;
  v_nap                   JSONB;
  v_pred_id               UUID;
  v_plan_ngan             UUID;
  v_plan_allocs           JSONB;
  v_pred_allocs_all       JSONB;
  v_in_allocs             BOOLEAN;
  v_alloc_banh_for_ngan   INTEGER;
  v_from_ngan             UUID;
  v_draft_ngan            UUID;
  v_note_text             TEXT;
  v_new_arr               JSONB;
BEGIN
  IF p_draft_ids IS NULL OR array_length(p_draft_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'Danh sách nháp trống.';
  END IF;

  SELECT COUNT(DISTINCT x) INTO v_dup_count FROM unnest(p_draft_ids) x;
  IF v_dup_count <> array_length(p_draft_ids, 1) THEN
    RAISE EXCEPTION 'Danh sách nháp có id trùng lặp.';
  END IF;

  IF (SELECT COUNT(*) FROM product_confirm_drafts WHERE id = ANY(p_draft_ids)) <> array_length(p_draft_ids, 1) THEN
    RAISE EXCEPTION 'Một số nháp không còn tồn tại — vui lòng tải lại danh sách.';
  END IF;
  IF (SELECT COUNT(*) FROM product_confirm_drafts WHERE id = ANY(p_draft_ids) AND created_by = p_user_id) <> array_length(p_draft_ids, 1) THEN
    RAISE EXCEPTION 'Không có quyền gửi một số nháp trong danh sách này.';
  END IF;

  SELECT role INTO v_actor_role FROM profiles WHERE id = p_user_id;

  PERFORM 1 FROM ngans
    WHERE id IN (SELECT DISTINCT ngan_id FROM product_confirm_drafts WHERE id = ANY(p_draft_ids))
    ORDER BY id FOR UPDATE;

  PERFORM 1 FROM lots lk
    WHERE lk.ma_lo IN (SELECT DISTINCT pcdk.ma_lo FROM product_confirm_drafts pcdk WHERE pcdk.id = ANY(p_draft_ids))
    ORDER BY lk.id FOR UPDATE;

  FOR v_draft IN
    SELECT * FROM product_confirm_drafts WHERE id = ANY(p_draft_ids) ORDER BY created_at ASC, id ASC
  LOOP
    IF public.product_shift_is_locked(v_draft.factory_id, v_draft.ngay_sx, v_draft.ca)
       AND v_actor_role IS DISTINCT FROM 'admin' THEN
      RAISE EXCEPTION 'Ca sản xuất % - Ca % của lô % đã được duyệt & khóa, không thể gửi nháp này.',
        v_draft.ngay_sx, v_draft.ca, v_draft.ma_lo;
    END IF;

    PERFORM pg_advisory_xact_lock(
      hashtext(v_draft.factory_id::text || ':' || lower(trim(COALESCE(v_draft.loai_csr, ''))) || ':' || lower(trim(v_draft.ma_lo)))
    );

    v_draft_ngan := v_draft.ngan_id;
    v_from_ngan := NULL;
    v_note_text := NULLIF(btrim(COALESCE(v_draft.ghi_chu_quet, '')), '');

    v_lot_id := NULL;
    v_lot_status := NULL;
    v_lot_csr := NULL;
    v_lot_banh := NULL;
    v_lot_boc := NULL;
    v_lot_ghi_chu_quet := NULL;
    SELECT l.id, l.trang_thai, l.loai_csr, l.loai_banh, l.boc, l.ghi_chu_quet
      INTO v_lot_id, v_lot_status, v_lot_csr, v_lot_banh, v_lot_boc, v_lot_ghi_chu_quet
      FROM lots l
      WHERE l.factory_id = v_draft.factory_id
        AND lower(trim(l.ma_lo)) = lower(trim(v_draft.ma_lo))
        AND lower(trim(COALESCE(l.loai_csr, ''))) = lower(trim(COALESCE(v_draft.loai_csr, '')))
      ORDER BY l.created_at DESC LIMIT 1;

    v_existing_banh := 0;
    IF v_lot_id IS NOT NULL THEN
      SELECT COALESCE(SUM(
        CASE v_draft.kien
          WHEN 'A' THEN ltk.kien_a WHEN 'B' THEN ltk.kien_b WHEN 'C' THEN ltk.kien_c WHEN 'D' THEN ltk.kien_d
        END
      ), 0) INTO v_existing_banh
      FROM lot_transactions ltk WHERE ltk.lot_id = v_lot_id;
    END IF;

    v_pred_id := NULL;
    v_plan_ngan := NULL;
    v_plan_allocs := NULL;
    v_pred_allocs_all := NULL;
    SELECT p.id,
      CASE v_draft.kien
        WHEN 'A' THEN p.kien_a_ngan_id WHEN 'B' THEN p.kien_b_ngan_id
        WHEN 'C' THEN p.kien_c_ngan_id WHEN 'D' THEN p.kien_d_ngan_id END,
      p.kien_allocations -> lower(v_draft.kien),
      COALESCE(p.kien_allocations, '{}'::jsonb)
      INTO v_pred_id, v_plan_ngan, v_plan_allocs, v_pred_allocs_all
      FROM lot_prediction_lots p
      WHERE p.factory_id = v_draft.factory_id
        AND lower(trim(p.ma_lo)) = lower(trim(v_draft.ma_lo))
        AND lower(trim(p.loai_csr)) = lower(trim(COALESCE(v_draft.loai_csr, '')))
        AND p.trang_thai <> 'Hủy'
      ORDER BY p.created_at DESC
      LIMIT 1;

    v_in_allocs := false;
    v_alloc_banh_for_ngan := NULL;
    IF jsonb_typeof(v_plan_allocs) = 'array' AND jsonb_array_length(v_plan_allocs) > 0 THEN
      SELECT EXISTS (
        SELECT 1 FROM jsonb_array_elements(v_plan_allocs) e
        WHERE NULLIF(e ->> 'ngan_id', '')::UUID = v_draft_ngan
      ) INTO v_in_allocs;

      IF v_in_allocs THEN
        SELECT COALESCE(SUM(GREATEST(0, COALESCE((e ->> 'banh')::INTEGER, 0))), 0)
          INTO v_alloc_banh_for_ngan
          FROM jsonb_array_elements(v_plan_allocs) e
          WHERE NULLIF(e ->> 'ngan_id', '')::UUID = v_draft_ngan;
      END IF;
    END IF;

    IF v_existing_banh = 0 AND NOT COALESCE(v_draft.is_tank_split, false) THEN
      IF NOT v_in_allocs AND v_plan_ngan IS NOT NULL AND v_plan_ngan IS DISTINCT FROM v_draft_ngan THEN
        PERFORM 1 FROM ngans WHERE id = v_plan_ngan FOR UPDATE;
        UPDATE product_confirm_drafts pcu SET ngan_id = v_plan_ngan WHERE pcu.id = v_draft.id;
        v_from_ngan := v_draft_ngan;
        v_draft_ngan := v_plan_ngan;
        IF jsonb_typeof(v_plan_allocs) = 'array' AND jsonb_array_length(v_plan_allocs) > 0 THEN
          SELECT COALESCE(SUM(GREATEST(0, COALESCE((e ->> 'banh')::INTEGER, 0))), 0)
            INTO v_alloc_banh_for_ngan
            FROM jsonb_array_elements(v_plan_allocs) e
            WHERE NULLIF(e ->> 'ngan_id', '')::UUID = v_draft_ngan;
          IF v_alloc_banh_for_ngan = 0 THEN v_alloc_banh_for_ngan := NULL; END IF;
        END IF;
      END IF;
    END IF;

    IF v_lot_id IS NULL THEN
      v_match := regexp_match(v_draft.ma_lo, '^(\d+)([a-z]*)/(\d{2,4})$');
      IF v_match IS NULL THEN
        RAISE EXCEPTION 'Mã lô "%" không hợp lệ.', v_draft.ma_lo;
      END IF;
      v_num := v_match[1]::INTEGER;
      v_suffix := v_match[2];
      v_year := v_match[3];
      INSERT INTO lots (
        factory_id, ma_lo, num, suffix, year, ngay_sx, ca, ngan_id, loai_csr, loai_banh,
        tong_banh, tong_kg, trang_thai, ghi_chu, ghi_chu_quet, day_chuyen, boc, tham, pallet, chi_thi
      ) VALUES (
        v_draft.factory_id, v_draft.ma_lo, v_num, v_suffix, v_year, v_draft.ngay_sx, v_draft.ca,
        v_draft_ngan, v_draft.loai_csr, v_draft.loai_banh, 0, 0, 'Dở dang', v_draft.ghi_chu,
        v_note_text, v_draft.day_chuyen, v_draft.boc, v_draft.tham, v_draft.pallet, v_draft.chi_thi
      ) RETURNING id INTO v_lot_id;
    ELSE
      IF v_lot_status NOT IN ('Dở dang', 'Do dang') THEN
        RAISE EXCEPTION 'Lô % đang ở trạng thái "%", không thể nhập thêm giao dịch.', v_draft.ma_lo, v_lot_status;
      END IF;

      IF v_lot_csr IS NOT NULL AND v_lot_csr IS DISTINCT FROM v_draft.loai_csr THEN
        RAISE EXCEPTION 'Cùng lô %, chủng loại (%) không khớp với kiện trước (%).', v_draft.ma_lo, v_draft.loai_csr, v_lot_csr;
      END IF;
      IF v_lot_banh IS NOT NULL AND v_lot_banh IS DISTINCT FROM v_draft.loai_banh THEN
        RAISE EXCEPTION 'Cùng lô %, loại bành (%kg) không khớp với kiện trước (%kg).', v_draft.ma_lo, v_draft.loai_banh, v_lot_banh;
      END IF;
      IF v_lot_boc IS NOT NULL AND v_lot_boc IS DISTINCT FROM v_draft.boc THEN
        RAISE EXCEPTION 'Cùng lô %, loại bọc (%) không khớp với kiện trước (%).', v_draft.ma_lo, v_draft.boc, v_lot_boc;
      END IF;

      IF v_note_text IS NOT NULL THEN
        IF NULLIF(btrim(COALESCE(v_lot_ghi_chu_quet, '')), '') IS NULL THEN
          UPDATE lots SET ghi_chu_quet = v_note_text WHERE id = v_lot_id;
        ELSIF position(lower(v_note_text) IN lower(v_lot_ghi_chu_quet)) = 0 THEN
          UPDATE lots SET ghi_chu_quet = v_lot_ghi_chu_quet || '; ' || v_note_text WHERE id = v_lot_id;
        END IF;
      END IF;
    END IF;

    SELECT (elem->>'max_per_kien')::INTEGER INTO v_max_per_kien
      FROM jsonb_array_elements(p_recomputed) elem
      WHERE (elem->>'draft_id')::UUID = v_draft.id;
    IF v_max_per_kien IS NULL THEN
      RAISE EXCEPTION 'Thiếu dữ liệu tính toán cho nháp %.', v_draft.id;
    END IF;
    v_so_kg := ROUND(v_draft.so_banh * v_draft.loai_banh, 2);

    IF v_existing_banh + v_draft.so_banh > v_max_per_kien THEN
      RAISE EXCEPTION 'Kiện % của lô % đã có % bành, nháp này (thêm % bành) sẽ vượt quá % bành cho phép.',
        v_draft.kien, v_draft.ma_lo, v_existing_banh, v_draft.so_banh, v_max_per_kien;
    END IF;

    v_existing_boc := NULL;
    v_existing_pallet := NULL;
    SELECT lt.boc, lt.pallet INTO v_existing_boc, v_existing_pallet
      FROM lot_transactions lt WHERE lt.lot_id = v_lot_id
      AND (
        CASE v_draft.kien
          WHEN 'A' THEN lt.kien_a WHEN 'B' THEN lt.kien_b WHEN 'C' THEN lt.kien_c WHEN 'D' THEN lt.kien_d
        END
      ) > 0
      ORDER BY lt.created_at DESC LIMIT 1;
    IF v_existing_boc IS NOT NULL AND v_existing_boc IS DISTINCT FROM v_draft.boc THEN
      RAISE EXCEPTION 'Bọc của kiện % lô % (%) không khớp lần nhập trước (%).', v_draft.kien, v_draft.ma_lo, v_draft.boc, v_existing_boc;
    END IF;
    IF v_existing_pallet IS NOT NULL AND array_length(v_existing_pallet, 1) > 0 AND v_existing_pallet IS DISTINCT FROM v_draft.pallet THEN
      RAISE EXCEPTION 'Pallet của kiện % lô % không khớp lần nhập trước.', v_draft.kien, v_draft.ma_lo;
    END IF;

    v_ngan_tong_kho := NULL;
    v_ngan_la_ho := false;
    SELECT tong_kho, trang_thai, ma_ngan, COALESCE(la_ho, false)
      INTO v_ngan_tong_kho, v_ngan_trang_thai, v_ngan_ma, v_ngan_la_ho
      FROM ngans WHERE id = v_draft_ngan AND factory_id = v_draft.factory_id;
    IF v_ngan_tong_kho IS NULL AND v_ngan_ma IS NULL THEN
      RAISE EXCEPTION 'Không tìm thấy ngăn nguồn cho lô % kiện %.', v_draft.ma_lo, v_draft.kien;
    END IF;
    IF v_ngan_trang_thai NOT IN ('Chờ sản xuất', 'Đang sản xuất') AND v_actor_role IS DISTINCT FROM 'admin' THEN
      RAISE EXCEPTION 'Ngăn % đang ở trạng thái "%" — không nhận thành phẩm (lô % kiện %). Báo quản trị viên mở lại ngăn.',
        v_ngan_ma, v_ngan_trang_thai, v_draft.ma_lo, v_draft.kien;
    END IF;

    IF v_ngan_la_ho AND v_alloc_banh_for_ngan IS NOT NULL THEN
      SELECT COALESCE(SUM(
        CASE v_draft.kien
          WHEN 'A' THEN ltk.kien_a WHEN 'B' THEN ltk.kien_b WHEN 'C' THEN ltk.kien_c WHEN 'D' THEN ltk.kien_d
        END
      ), 0) INTO v_existing_banh_on_ngan
      FROM lot_transactions ltk
      WHERE ltk.lot_id = v_lot_id AND ltk.ngan_id = v_draft_ngan;

      IF v_existing_banh_on_ngan + v_draft.so_banh > v_alloc_banh_for_ngan THEN
        RAISE EXCEPTION 'Hồ % chỉ được dự kiến tối đa % bành cho kiện % lô % (đã ghi %, thêm % sẽ vượt dự kiến).',
          v_ngan_ma, v_alloc_banh_for_ngan, v_draft.kien, v_draft.ma_lo, v_existing_banh_on_ngan, v_draft.so_banh;
      END IF;
    END IF;

    SELECT COALESCE(SUM(lt.so_kg), 0) INTO v_existing_real_kg
      FROM lot_transactions lt JOIN lots l ON l.id = lt.lot_id
      WHERE lt.ngan_id = v_draft_ngan AND l.factory_id = v_draft.factory_id;

    IF v_ngan_la_ho THEN
      -- 2026-12-13: Mủ nước nới trần 105% quy khô hồ (QK chỉ là ước tính).
      v_cap_kg := COALESCE(v_ngan_tong_kho, 0) * 1.05;
      IF v_existing_real_kg + v_so_kg > v_cap_kg + 0.01 THEN
        RAISE EXCEPTION 'Hồ % sẽ vượt quá 105%% quy khô hồ (% / % kg) sau khi gửi lô % kiện % — vui lòng kiểm tra lại hoặc tách hồ.',
          v_ngan_ma, ROUND(v_existing_real_kg + v_so_kg), ROUND(v_cap_kg), v_draft.ma_lo, v_draft.kien;
      END IF;
    ELSE
      v_cap_kg := COALESCE(v_ngan_tong_kho, 0) * 1.1;
      IF v_existing_real_kg + v_so_kg > v_cap_kg + 0.01 THEN
        RAISE EXCEPTION 'Ngăn % sẽ vượt quá 110%% sau khi gửi lô % kiện % — vui lòng kiểm tra lại.', v_ngan_ma, v_draft.ma_lo, v_draft.kien;
      END IF;
    END IF;

    v_nap := '{}'::jsonb;
    IF NULLIF(btrim(COALESCE(v_draft.nap, '')), '') IS NOT NULL THEN
      v_nap := lot_nap_sanitize(
        v_draft.factory_id,
        jsonb_build_object(lower(v_draft.kien), btrim(v_draft.nap)),
        ARRAY[
          CASE WHEN v_draft.kien = 'A' THEN v_draft.so_banh ELSE 0 END,
          CASE WHEN v_draft.kien = 'B' THEN v_draft.so_banh ELSE 0 END,
          CASE WHEN v_draft.kien = 'C' THEN v_draft.so_banh ELSE 0 END,
          CASE WHEN v_draft.kien = 'D' THEN v_draft.so_banh ELSE 0 END
        ],
        v_draft.pallet
      );
    END IF;

    INSERT INTO lot_transactions (lot_id, ngan_id, ca, ngay_nhap, kien_a, kien_b, kien_c, kien_d, so_banh, so_kg, created_by, boc, pallet, chi_thi, nap, quet_luc, ghi_chu_quet)
    VALUES (
      v_lot_id, v_draft_ngan, v_draft.ca, v_draft.ngay_sx,
      CASE WHEN v_draft.kien = 'A' THEN v_draft.so_banh ELSE 0 END,
      CASE WHEN v_draft.kien = 'B' THEN v_draft.so_banh ELSE 0 END,
      CASE WHEN v_draft.kien = 'C' THEN v_draft.so_banh ELSE 0 END,
      CASE WHEN v_draft.kien = 'D' THEN v_draft.so_banh ELSE 0 END,
      v_draft.so_banh, v_so_kg, v_draft.created_by, v_draft.boc, v_draft.pallet, v_draft.chi_thi, v_nap, v_draft.created_at, v_note_text
    );

    -- Đồng bộ phần tách hồ sang lot_prediction_lots.kien_allocations để dự đoán hồ tiếp theo không trừ đúp
    IF v_ngan_la_ho AND v_pred_id IS NOT NULL AND NOT v_in_allocs
       AND (COALESCE(v_draft.is_tank_split, false) OR (jsonb_typeof(v_plan_allocs) = 'array' AND jsonb_array_length(v_plan_allocs) > 0)) THEN
      v_new_arr := CASE
        WHEN jsonb_typeof(v_plan_allocs) = 'array' THEN v_plan_allocs
        ELSE '[]'::jsonb
      END;
      v_new_arr := v_new_arr || jsonb_build_array(
        jsonb_build_object(
          'ngan_id', v_draft_ngan,
          'batch_id', NULL,
          'banh', v_draft.so_banh,
          'kg', v_so_kg,
          'from_split', true
        )
      );
      UPDATE lot_prediction_lots
      SET kien_allocations = jsonb_set(COALESCE(kien_allocations, '{}'::jsonb), ARRAY[lower(v_draft.kien)], v_new_arr, true),
          real_lot_id = COALESCE(real_lot_id, v_lot_id)
      WHERE id = v_pred_id;
    END IF;

    IF v_draft.boc IS NOT NULL THEN
      UPDATE lot_transactions ltb SET boc = v_draft.boc WHERE ltb.lot_id = v_lot_id;
    END IF;

    DELETE FROM product_confirm_drafts pcd WHERE pcd.id = v_draft.id;
    v_touched_lots := array_append(v_touched_lots, v_lot_id);
    v_touched_ngans := array_append(v_touched_ngans, v_draft_ngan);

    RETURN QUERY SELECT v_draft.id, v_lot_id, v_draft.ma_lo, v_draft.kien, v_so_kg, v_from_ngan;
  END LOOP;

  FOR v_lot_id IN SELECT DISTINCT unnest(v_touched_lots) LOOP
    PERFORM sync_lot_master_snapshot(v_lot_id);
  END LOOP;

  FOR v_ngan_id IN SELECT DISTINCT unnest(v_touched_ngans) LOOP
    PERFORM sync_ngan_production_status(v_ngan_id);
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.submit_confirm_draft_batch(UUID[], UUID, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_confirm_draft_batch(UUID[], UUID, JSONB) TO service_role;

-- ── 3. create_lot_prediction_batch (chép 20261267 + dự đoán hồ 105%) ─
CREATE OR REPLACE FUNCTION public.create_lot_prediction_batch(
  p_factory_id              UUID,
  p_ngan_id                 UUID,
  p_day_chuyen              TEXT,
  p_loai_csr                TEXT,
  p_loai_banh               NUMERIC,
  p_boc                     TEXT,
  p_tham                    TEXT,
  p_suffix                  TEXT,
  p_year                    TEXT,
  p_kien_weight_kg          NUMERIC,
  p_existing_real_kg        NUMERIC,
  p_requested_lot_count     INTEGER,
  p_carry_resolution        TEXT,
  p_created_by              UUID,
  p_reserved_kg             NUMERIC DEFAULT 0,
  p_real_lot_ma_lo          TEXT DEFAULT NULL,
  p_real_lot_num            INTEGER DEFAULT NULL,
  p_real_unassignable_kien  TEXT[] DEFAULT NULL,
  p_requested_trailing_kien INTEGER DEFAULT NULL,
  p_closes_ngan             BOOLEAN DEFAULT false,
  p_override_start_num      INTEGER DEFAULT NULL,
  p_continue_lot_id         UUID DEFAULT NULL,
  p_requested_trailing_banh INTEGER DEFAULT NULL,
  p_max_per_kien            INTEGER DEFAULT NULL
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ngan                RECORD;
  v_is_latex            BOOLEAN;
  v_max_per_kien        INTEGER;
  v_pending             public.lot_prediction_lots;
  v_pending_found       BOOLEAN := false;
  v_bridge_needed       BOOLEAN := false;
  v_batch_id            UUID;
  v_cap_kg              NUMERIC;
  v_used_kg_predicted   NUMERIC;
  v_used_kg             NUMERIC;
  v_available_kg        NUMERIC;
  v_continue            BOOLEAN := false;
  v_next_num            INTEGER;
  v_max_series_num      INTEGER;
  v_fresh_start_num     INTEGER;
  v_lot_weight_kg       NUMERIC;
  v_n_max               INTEGER;
  v_n                   INTEGER;
  v_leftover_kg         NUMERIC;
  v_leftover_kien_count INTEGER;
  v_after_kien_kg       NUMERIC;
  v_leftover_banh_count INTEGER := 0;
  v_partial_letter      TEXT := NULL;
  v_trailing_allocs     JSONB := '{}'::jsonb;
  v_created_ids         UUID[] := '{}';
  v_new_id              UUID;
  v_ma_lo               TEXT;
  v_i                   INTEGER;
  v_unassignable        TEXT[];
  v_pending_unassign    TEXT[];
  v_pending_mpk         INTEGER;
  v_allocs              JSONB;
  v_ka UUID; v_kb UUID; v_kc UUID; v_kd UUID;
  v_ba UUID; v_bb UUID; v_bc UUID; v_bd UUID;
  v_letter              TEXT;
  v_cur_ngan            UUID;
  v_alloc_banh          INTEGER;
  v_real_banh           INTEGER;
  v_draft_banh          INTEGER;
  v_existing_banh       INTEGER;
  v_need_banh           INTEGER;
  v_take_banh           INTEGER;
  v_take_kg             NUMERIC;
  v_arr                 JSONB;
  v_all_filled          BOOLEAN;
  v_pending_real_lot_id UUID;
  v_check_banh          INTEGER;
BEGIN
  SELECT * INTO v_ngan FROM ngans WHERE id = p_ngan_id AND factory_id = p_factory_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ngăn không tìm thấy hoặc không thuộc nhà máy này';
  END IF;

  v_is_latex := (
    lower(COALESCE(p_day_chuyen, '')) LIKE '%nước%'
    OR lower(COALESCE(p_day_chuyen, '')) LIKE '%nuoc%'
    OR lot_prediction_ngan_day_chuyen(v_ngan.loai_nl) = 'Mủ nước'
  );
  v_max_per_kien := GREATEST(
    1,
    COALESCE(
      NULLIF(p_max_per_kien, 0),
      ROUND(p_kien_weight_kg / GREATEST(COALESCE(p_loai_banh, 35), 0.01))::INTEGER,
      36
    )
  );

  -- Mủ nước: dự đoán tối đa 105% QK hồ (2026-12-13); Mủ tạp: giữ trần 110%
  v_cap_kg := CASE WHEN v_is_latex THEN COALESCE(v_ngan.tong_kho, 0) * 1.05 ELSE COALESCE(v_ngan.tong_kho, 0) * 1.10 END;

  SELECT COALESCE(u.predicted_kg, 0) INTO v_used_kg_predicted
  FROM lot_prediction_ngans_used_kg(p_factory_id, ARRAY[p_ngan_id]) u;
  v_used_kg_predicted := COALESCE(v_used_kg_predicted, 0);

  v_used_kg := COALESCE(p_existing_real_kg, 0) + v_used_kg_predicted + COALESCE(p_reserved_kg, 0);
  v_available_kg := GREATEST(0, v_cap_kg - v_used_kg);

  IF p_continue_lot_id IS NOT NULL AND p_carry_resolution = 'continue' THEN
    SELECT p.* INTO v_pending
    FROM lot_prediction_lots p
    WHERE p.id = p_continue_lot_id
      AND p.factory_id = p_factory_id
      AND lower(trim(COALESCE(p.loai_csr, ''))) = lower(trim(p_loai_csr))
      AND p.loai_banh = p_loai_banh
      AND lower(trim(COALESCE(p.suffix, ''))) = lower(trim(COALESCE(p_suffix, '')))
      AND p.year = p_year
      AND p.trang_thai <> 'Hủy'
      AND public.lot_prediction_has_open_slot(p, v_max_per_kien)
    FOR UPDATE;
    v_pending_found := FOUND;
  END IF;

  IF NOT v_pending_found THEN
    SELECT p.* INTO v_pending
    FROM lot_prediction_lots p
    WHERE p.factory_id = p_factory_id
      AND lower(trim(COALESCE(p.loai_csr, ''))) = lower(trim(p_loai_csr))
      AND p.loai_banh = p_loai_banh
      AND lower(trim(COALESCE(p.suffix, ''))) = lower(trim(COALESCE(p_suffix, '')))
      AND p.year = p_year
      AND p.trang_thai <> 'Hủy'
      AND p.carry_over_status <> 'abandoned'
      AND public.lot_prediction_has_open_slot(p, v_max_per_kien)
    ORDER BY (CASE WHEN p.carry_over_status = 'pending' THEN 0 ELSE 1 END), p.num DESC, p.created_at DESC
    LIMIT 1
    FOR UPDATE;
    v_pending_found := FOUND;
  END IF;

  IF v_pending_found AND p_carry_resolution IS NULL THEN
    RAISE EXCEPTION 'CARRY_PENDING:%:%', v_pending.id, v_pending.ma_lo;
  END IF;

  IF NOT v_pending_found AND p_real_lot_ma_lo IS NOT NULL THEN
    PERFORM 1 FROM lot_prediction_lots
    WHERE factory_id = p_factory_id
      AND lower(trim(loai_csr)) = lower(trim(p_loai_csr))
      AND lower(trim(ma_lo)) = lower(trim(p_real_lot_ma_lo))
      AND trang_thai <> 'Hủy';
    IF NOT FOUND THEN
      v_bridge_needed := true;
    END IF;
  END IF;

  INSERT INTO lot_prediction_batches (
    factory_id, ngan_id, day_chuyen, loai_csr, loai_banh, boc, tham, suffix, year,
    requested_lot_count, suggested_lot_count, ngan_tong_kho_snapshot, ngan_used_kg_snapshot,
    carry_from_prediction_lot_id, closes_ngan, created_by
  ) VALUES (
    p_factory_id, p_ngan_id, p_day_chuyen, p_loai_csr, p_loai_banh, p_boc, p_tham, p_suffix, p_year,
    p_requested_lot_count, 0, COALESCE(v_ngan.tong_kho, 0), v_used_kg,
    CASE WHEN v_pending_found THEN v_pending.id ELSE NULL END, COALESCE(p_closes_ngan, false), p_created_by
  ) RETURNING id INTO v_batch_id;

  IF v_pending_found AND p_carry_resolution = 'skip' THEN
    UPDATE lot_prediction_lots
      SET carry_over_status = 'abandoned', last_batch_id = v_batch_id
      WHERE id = v_pending.id;
    v_pending_found := false;
  END IF;

  IF v_bridge_needed THEN
    v_unassignable := COALESCE(p_real_unassignable_kien, '{}');
    INSERT INTO lot_prediction_lots (
      factory_id, ma_lo, num, suffix, year, loai_csr, loai_banh, boc, tham,
      kien_weight_kg, max_per_kien, origin_batch_id, last_batch_id, unassignable_kien,
      carry_over_status, trang_thai, created_by
    ) VALUES (
      p_factory_id, p_real_lot_ma_lo, p_real_lot_num, p_suffix, p_year, p_loai_csr, p_loai_banh, p_boc, p_tham,
      p_kien_weight_kg, v_max_per_kien, v_batch_id, v_batch_id, v_unassignable,
      'pending', 'Dự kiến', p_created_by
    ) RETURNING id INTO v_new_id;
    SELECT * INTO v_pending FROM lot_prediction_lots WHERE id = v_new_id;
    v_pending_found := true;
  END IF;

  v_continue := v_pending_found AND (p_carry_resolution = 'continue' OR v_bridge_needed);

  -- Dãy số lô theo (factory_id, loai_csr, suffix, year) — KHÔNG lọc theo loai_banh
  SELECT GREATEST(
    COALESCE((SELECT MAX(num) FROM lots
      WHERE factory_id = p_factory_id
        AND lower(trim(COALESCE(loai_csr, ''))) = lower(trim(p_loai_csr))
        AND lower(trim(COALESCE(suffix, ''))) = lower(trim(COALESCE(p_suffix, '')))
        AND year = p_year), 0),
    COALESCE((SELECT MAX(num) FROM lot_prediction_lots
      WHERE factory_id = p_factory_id
        AND lower(trim(COALESCE(loai_csr, ''))) = lower(trim(p_loai_csr))
        AND lower(trim(COALESCE(suffix, ''))) = lower(trim(COALESCE(p_suffix, '')))
        AND year = p_year
        AND trang_thai <> 'Hủy'), 0)
  ) INTO v_max_series_num;

  IF v_continue THEN
    SELECT COALESCE(array_agg(lower(u)), '{}'::text[]) INTO v_pending_unassign
      FROM unnest(COALESCE(v_pending.unassignable_kien, '{}'::text[])) u;
    v_pending_mpk := GREATEST(1, COALESCE(v_pending.max_per_kien, v_max_per_kien, 36));
    v_allocs := COALESCE(v_pending.kien_allocations, '{}'::jsonb);
    v_ka := v_pending.kien_a_ngan_id; v_kb := v_pending.kien_b_ngan_id;
    v_kc := v_pending.kien_c_ngan_id; v_kd := v_pending.kien_d_ngan_id;
    v_ba := v_pending.kien_a_batch_id; v_bb := v_pending.kien_b_batch_id;
    v_bc := v_pending.kien_c_batch_id; v_bd := v_pending.kien_d_batch_id;

    -- Tìm real_lot_id tương ứng của lô dở dang để không trừ đúp các bành đã quét thực tế (vd tách hồ)
    v_pending_real_lot_id := v_pending.real_lot_id;
    IF v_pending_real_lot_id IS NULL THEN
      SELECT l.id INTO v_pending_real_lot_id
      FROM lots l
      WHERE l.factory_id = p_factory_id
        AND lower(trim(l.ma_lo)) = lower(trim(v_pending.ma_lo))
        AND lower(trim(COALESCE(l.loai_csr, ''))) = lower(trim(v_pending.loai_csr))
      ORDER BY l.created_at DESC
      LIMIT 1;
    END IF;

    FOREACH v_letter IN ARRAY ARRAY['a', 'b', 'c', 'd'] LOOP
      v_cur_ngan := CASE v_letter WHEN 'a' THEN v_ka WHEN 'b' THEN v_kb WHEN 'c' THEN v_kc ELSE v_kd END;
      v_alloc_banh := public.lot_prediction_kien_allocated_banh(v_allocs, v_letter, v_cur_ngan, v_pending_unassign, v_pending_mpk);

      v_real_banh := 0;
      IF v_pending_real_lot_id IS NOT NULL THEN
        SELECT COALESCE(SUM(CASE v_letter
          WHEN 'a' THEN lt.kien_a WHEN 'b' THEN lt.kien_b WHEN 'c' THEN lt.kien_c ELSE lt.kien_d END), 0)::INTEGER
        INTO v_real_banh
        FROM lot_transactions lt
        WHERE lt.lot_id = v_pending_real_lot_id;
      END IF;

      SELECT COALESCE(SUM(d.so_banh), 0)::INTEGER INTO v_draft_banh
      FROM product_confirm_drafts d
      WHERE d.factory_id = p_factory_id
        AND lower(trim(d.ma_lo)) = lower(trim(v_pending.ma_lo))
        AND lower(trim(COALESCE(d.loai_csr, ''))) = lower(trim(v_pending.loai_csr))
        AND lower(d.kien) = v_letter;

      v_existing_banh := GREATEST(v_alloc_banh, v_real_banh + v_draft_banh);
      v_need_banh := GREATEST(0, v_pending_mpk - v_existing_banh);
      CONTINUE WHEN v_need_banh <= 0;

      IF v_is_latex THEN
        v_take_banh := LEAST(v_need_banh, GREATEST(0, FLOOR((v_available_kg + 0.0001) / GREATEST(p_loai_banh, 0.01))::INTEGER));
        EXIT WHEN v_take_banh <= 0;

        IF v_existing_banh = 0 AND v_take_banh = v_pending_mpk THEN
          v_take_kg := LEAST(v_available_kg, v_pending.kien_weight_kg);
          CASE v_letter
            WHEN 'a' THEN v_ka := p_ngan_id; v_ba := v_batch_id;
            WHEN 'b' THEN v_kb := p_ngan_id; v_bb := v_batch_id;
            WHEN 'c' THEN v_kc := p_ngan_id; v_bc := v_batch_id;
            ELSE v_kd := p_ngan_id; v_bd := v_batch_id;
          END CASE;
          v_available_kg := GREATEST(0, v_available_kg - v_take_kg);
        ELSE
          v_take_kg := ROUND(v_take_banh * p_loai_banh, 2);
          v_arr := CASE
            WHEN jsonb_typeof(v_allocs -> v_letter) = 'array' THEN v_allocs -> v_letter
            ELSE '[]'::jsonb
          END;
          v_arr := v_arr || jsonb_build_array(
            jsonb_build_object('ngan_id', p_ngan_id, 'batch_id', v_batch_id, 'banh', v_take_banh, 'kg', v_take_kg)
          );
          v_allocs := jsonb_set(v_allocs, ARRAY[v_letter], v_arr, true);
          CASE v_letter
            WHEN 'a' THEN v_ka := COALESCE(v_ka, p_ngan_id); v_ba := v_batch_id;
            WHEN 'b' THEN v_kb := COALESCE(v_kb, p_ngan_id); v_bb := v_batch_id;
            WHEN 'c' THEN v_kc := COALESCE(v_kc, p_ngan_id); v_bc := v_batch_id;
            ELSE v_kd := COALESCE(v_kd, p_ngan_id); v_bd := v_batch_id;
          END CASE;
          v_available_kg := GREATEST(0, v_available_kg - v_take_kg);
        END IF;
      ELSE
        EXIT WHEN v_available_kg < v_pending.kien_weight_kg;
        IF v_existing_banh = 0 THEN
          CASE v_letter
            WHEN 'a' THEN v_ka := p_ngan_id; v_ba := v_batch_id;
            WHEN 'b' THEN v_kb := p_ngan_id; v_bb := v_batch_id;
            WHEN 'c' THEN v_kc := p_ngan_id; v_bc := v_batch_id;
            ELSE v_kd := p_ngan_id; v_bd := v_batch_id;
          END CASE;
          v_available_kg := GREATEST(0, v_available_kg - v_pending.kien_weight_kg);
        END IF;
      END IF;
    END LOOP;

    v_all_filled := true;
    FOREACH v_letter IN ARRAY ARRAY['a', 'b', 'c', 'd'] LOOP
      v_cur_ngan := CASE v_letter WHEN 'a' THEN v_ka WHEN 'b' THEN v_kb WHEN 'c' THEN v_kc ELSE v_kd END;
      v_alloc_banh := public.lot_prediction_kien_allocated_banh(v_allocs, v_letter, v_cur_ngan, v_pending_unassign, v_pending_mpk);
      v_real_banh := 0;
      IF v_pending_real_lot_id IS NOT NULL THEN
        SELECT COALESCE(SUM(CASE v_letter
          WHEN 'a' THEN lt.kien_a WHEN 'b' THEN lt.kien_b WHEN 'c' THEN lt.kien_c ELSE lt.kien_d END), 0)::INTEGER
        INTO v_real_banh
        FROM lot_transactions lt
        WHERE lt.lot_id = v_pending_real_lot_id;
      END IF;
      SELECT COALESCE(SUM(d.so_banh), 0)::INTEGER INTO v_draft_banh
      FROM product_confirm_drafts d
      WHERE d.factory_id = p_factory_id
        AND lower(trim(d.ma_lo)) = lower(trim(v_pending.ma_lo))
        AND lower(trim(COALESCE(d.loai_csr, ''))) = lower(trim(v_pending.loai_csr))
        AND lower(d.kien) = v_letter;
      v_check_banh := GREATEST(v_alloc_banh, v_real_banh + v_draft_banh);
      IF v_check_banh < v_pending_mpk THEN
        v_all_filled := false;
      END IF;
    END LOOP;

    UPDATE lot_prediction_lots SET
      kien_a_ngan_id = v_ka, kien_b_ngan_id = v_kb, kien_c_ngan_id = v_kc, kien_d_ngan_id = v_kd,
      kien_a_batch_id = v_ba, kien_b_batch_id = v_bb, kien_c_batch_id = v_bc, kien_d_batch_id = v_bd,
      kien_allocations = v_allocs,
      max_per_kien = v_pending_mpk,
      real_lot_id = COALESCE(real_lot_id, v_pending_real_lot_id),
      carry_over_status = CASE WHEN v_all_filled THEN 'continued' ELSE 'pending' END,
      last_batch_id = v_batch_id
    WHERE id = v_pending.id;

    v_next_num := GREATEST(v_pending.num, v_max_series_num);
  ELSE
    IF p_override_start_num IS NOT NULL THEN
      v_ma_lo := CASE WHEN p_suffix = '' THEN p_override_start_num || '/' || p_year
                       ELSE p_override_start_num || p_suffix || '/' || p_year END;
      IF EXISTS (
           SELECT 1 FROM lots
           WHERE factory_id = p_factory_id
             AND lower(trim(COALESCE(loai_csr, ''))) = lower(trim(p_loai_csr))
             AND lower(trim(ma_lo)) = lower(trim(v_ma_lo))
         )
         OR EXISTS (
           SELECT 1 FROM lot_prediction_lots
           WHERE factory_id = p_factory_id
             AND lower(trim(loai_csr)) = lower(trim(p_loai_csr))
             AND lower(trim(ma_lo)) = lower(trim(v_ma_lo))
             AND trang_thai <> 'Hủy'
         ) THEN
        RAISE EXCEPTION 'Số lô % đã tồn tại ở chủng loại % (trùng mã lô %), vui lòng chọn số khác.',
          p_override_start_num, p_loai_csr, v_ma_lo;
      END IF;
      v_next_num := p_override_start_num;
    ELSE
      v_next_num := v_max_series_num + 1;
    END IF;
  END IF;

  v_fresh_start_num := CASE WHEN v_continue THEN v_next_num + 1 ELSE v_next_num END;

  v_lot_weight_kg := 4 * p_kien_weight_kg;
  v_n_max := FLOOR((v_available_kg + 0.0001) / v_lot_weight_kg)::INTEGER;
  v_n := LEAST(COALESCE(p_requested_lot_count, v_n_max), v_n_max);
  IF v_n < 0 THEN v_n := 0; END IF;

  v_i := 0;
  WHILE v_i < v_n LOOP
    v_ma_lo := CASE WHEN p_suffix = '' THEN (v_fresh_start_num + v_i) || '/' || p_year
                     ELSE (v_fresh_start_num + v_i) || p_suffix || '/' || p_year END;
    INSERT INTO lot_prediction_lots (
      factory_id, ma_lo, num, suffix, year, loai_csr, loai_banh, boc, tham,
      kien_weight_kg, max_per_kien, origin_batch_id, last_batch_id,
      kien_a_ngan_id, kien_b_ngan_id, kien_c_ngan_id, kien_d_ngan_id,
      kien_a_batch_id, kien_b_batch_id, kien_c_batch_id, kien_d_batch_id,
      carry_over_status, trang_thai, created_by
    ) VALUES (
      p_factory_id, v_ma_lo, v_fresh_start_num + v_i, p_suffix, p_year, p_loai_csr, p_loai_banh, p_boc, p_tham,
      p_kien_weight_kg, v_max_per_kien, v_batch_id, v_batch_id,
      p_ngan_id, p_ngan_id, p_ngan_id, p_ngan_id,
      v_batch_id, v_batch_id, v_batch_id, v_batch_id,
      'none', 'Dự kiến', p_created_by
    ) RETURNING id INTO v_new_id;
    v_created_ids := array_append(v_created_ids, v_new_id);
    v_i := v_i + 1;
  END LOOP;

  IF v_n = v_n_max OR p_requested_trailing_kien IS NOT NULL OR p_requested_trailing_banh IS NOT NULL THEN
    v_leftover_kg := GREATEST(0, v_available_kg - v_n * v_lot_weight_kg);
    v_leftover_kien_count := LEAST(FLOOR((v_leftover_kg + 0.0001) / p_kien_weight_kg)::INTEGER, 3);
    IF p_requested_trailing_kien IS NOT NULL THEN
      v_leftover_kien_count := LEAST(GREATEST(p_requested_trailing_kien, 0), v_leftover_kien_count);
    END IF;

    v_after_kien_kg := GREATEST(0, v_leftover_kg - v_leftover_kien_count * p_kien_weight_kg);
    v_leftover_banh_count := 0;
    IF v_is_latex THEN
      v_leftover_banh_count := LEAST(
        v_max_per_kien - 1,
        GREATEST(0, FLOOR((v_after_kien_kg + 0.0001) / GREATEST(p_loai_banh, 0.01))::INTEGER)
      );
      IF p_requested_trailing_banh IS NOT NULL THEN
        v_leftover_banh_count := LEAST(GREATEST(p_requested_trailing_banh, 0), v_leftover_banh_count);
      END IF;
    END IF;

    IF v_leftover_kien_count >= 1 OR v_leftover_banh_count >= 1 THEN
      v_ma_lo := CASE WHEN p_suffix = '' THEN (v_fresh_start_num + v_n) || '/' || p_year
                       ELSE (v_fresh_start_num + v_n) || p_suffix || '/' || p_year END;

      v_trailing_allocs := '{}'::jsonb;
      v_partial_letter := NULL;
      IF v_leftover_banh_count >= 1 THEN
        v_partial_letter := CASE v_leftover_kien_count
          WHEN 0 THEN 'a'
          WHEN 1 THEN 'b'
          WHEN 2 THEN 'c'
          ELSE 'd'
        END;
        v_trailing_allocs := jsonb_build_object(
          v_partial_letter,
          jsonb_build_array(
            jsonb_build_object(
              'ngan_id', p_ngan_id,
              'batch_id', v_batch_id,
              'banh', v_leftover_banh_count,
              'kg', ROUND(v_leftover_banh_count * p_loai_banh, 2)
            )
          )
        );
      END IF;

      INSERT INTO lot_prediction_lots (
        factory_id, ma_lo, num, suffix, year, loai_csr, loai_banh, boc, tham,
        kien_weight_kg, max_per_kien, kien_allocations, origin_batch_id, last_batch_id,
        kien_a_ngan_id, kien_b_ngan_id, kien_c_ngan_id, kien_d_ngan_id,
        kien_a_batch_id, kien_b_batch_id, kien_c_batch_id, kien_d_batch_id,
        carry_over_status, trang_thai, created_by
      ) VALUES (
        p_factory_id, v_ma_lo, v_fresh_start_num + v_n, p_suffix, p_year, p_loai_csr, p_loai_banh, p_boc, p_tham,
        p_kien_weight_kg, v_max_per_kien, v_trailing_allocs, v_batch_id, v_batch_id,
        CASE WHEN v_leftover_kien_count >= 1 OR v_partial_letter = 'a' THEN p_ngan_id ELSE NULL END,
        CASE WHEN v_leftover_kien_count >= 2 OR v_partial_letter = 'b' THEN p_ngan_id ELSE NULL END,
        CASE WHEN v_leftover_kien_count >= 3 OR v_partial_letter = 'c' THEN p_ngan_id ELSE NULL END,
        CASE WHEN v_partial_letter = 'd' THEN p_ngan_id ELSE NULL END,
        CASE WHEN v_leftover_kien_count >= 1 OR v_partial_letter = 'a' THEN v_batch_id ELSE NULL END,
        CASE WHEN v_leftover_kien_count >= 2 OR v_partial_letter = 'b' THEN v_batch_id ELSE NULL END,
        CASE WHEN v_leftover_kien_count >= 3 OR v_partial_letter = 'c' THEN v_batch_id ELSE NULL END,
        CASE WHEN v_partial_letter = 'd' THEN v_batch_id ELSE NULL END,
        'pending', 'Dự kiến', p_created_by
      ) RETURNING id INTO v_new_id;
      v_created_ids := array_append(v_created_ids, v_new_id);
    END IF;
  END IF;

  UPDATE lot_prediction_batches SET suggested_lot_count = v_n_max WHERE id = v_batch_id;

  RETURN jsonb_build_object(
    'batch_id', v_batch_id,
    'suggested_lot_count', v_n_max,
    'created_count', v_n,
    'trailing_kien_count', COALESCE(v_leftover_kien_count, 0),
    'trailing_banh_count', COALESCE(v_leftover_banh_count, 0),
    'next_num', v_fresh_start_num,
    'carry_continued', v_continue,
    'created_ids', to_jsonb(v_created_ids)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_lot_prediction_batch(
  UUID, UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, INTEGER, TEXT, UUID,
  NUMERIC, TEXT, INTEGER, TEXT[], INTEGER, BOOLEAN, INTEGER, UUID, INTEGER, INTEGER
) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_lot_prediction_batch(
  UUID, UUID, TEXT, TEXT, NUMERIC, TEXT, TEXT, TEXT, TEXT, NUMERIC, NUMERIC, INTEGER, TEXT, UUID,
  NUMERIC, TEXT, INTEGER, TEXT[], INTEGER, BOOLEAN, INTEGER, UUID, INTEGER, INTEGER
) TO service_role;
