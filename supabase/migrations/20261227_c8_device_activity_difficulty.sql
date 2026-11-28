-- C8 Bổ sung (2026-11-28). Chạy SAU 20261226, TRƯỚC deploy. Mọi câu idempotent — chạy lại cả file an toàn.
-- Kế hoạch: .claude/plans/cham-cong-c8-bo-sung-2026-11-28.md. Mọi chỉ số CHỈ CẢNH BÁO, không tự trừ điểm.
--   B1. Nhật ký thiết bị (1 dòng / tài khoản / máy / ngày) + máy dùng chung + RPC báo cáo nghi vấn.
--   B2. Phân tích thao tác (dồn cuối tháng, nhập trễ).
--   B3. Độ khó việc KPI.

-- ══════════════ 0. Quyền ══════════════
insert into public.permissions (code, module_name, action_name) values
  ('attendance.audit', 'attendance', 'audit')
on conflict (code) do nothing;
insert into public.role_permissions (role, permission_code) values ('admin', 'attendance.audit')
on conflict do nothing;

create or replace function public.attendance_can_audit()
returns boolean language sql stable security definer set search_path = public as $$
  select public.current_profile_is_admin() or public.current_profile_has_permission('attendance.audit');
$$;
grant execute on function public.attendance_can_audit() to authenticated, service_role;

-- ══════════════ B1. Nhật ký thiết bị ══════════════
create table if not exists public.app_device_sessions (
  id          uuid primary key default gen_random_uuid(),
  factory_id  uuid not null references public.factories(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  device_id   text not null check (length(device_id) between 8 and 64),
  ngay        date not null,
  first_at    timestamptz not null default now(),
  last_at     timestamptz not null default now(),
  so_lan      integer not null default 1,
  ip          text,
  user_agent  text,
  unique (factory_id, user_id, device_id, ngay)
);
create index if not exists idx_app_device_sessions_day on public.app_device_sessions (factory_id, ngay);
create index if not exists idx_app_device_sessions_device on public.app_device_sessions (factory_id, device_id, ngay);

alter table public.app_device_sessions enable row level security;
drop policy if exists "app_device_sessions_select" on public.app_device_sessions;
create policy "app_device_sessions_select" on public.app_device_sessions
  for select using (
    user_id = auth.uid()
    or (factory_id = public.current_profile_factory_id() and public.attendance_can_audit())
  );

-- Ghi CHỈ qua route /api/device-log (service role). Giữ first_at, cập nhật last_at, tăng so_lan; IP / UA lấy lần mới nhất.
create or replace function public.app_device_log_upsert(
  p_factory_id uuid, p_user_id uuid, p_device_id text, p_ip text, p_user_agent text
) returns void
language sql security definer set search_path = public as $$
  insert into public.app_device_sessions (factory_id, user_id, device_id, ngay, ip, user_agent)
  values (p_factory_id, p_user_id, p_device_id, (now() at time zone 'Asia/Ho_Chi_Minh')::date,
          left(p_ip, 100), left(p_user_agent, 400))
  on conflict (factory_id, user_id, device_id, ngay) do update
     set last_at = now(),
         so_lan = public.app_device_sessions.so_lan + 1,
         ip = coalesce(excluded.ip, public.app_device_sessions.ip),
         user_agent = coalesce(excluded.user_agent, public.app_device_sessions.user_agent);
$$;
revoke all on function public.app_device_log_upsert(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.app_device_log_upsert(uuid, uuid, text, text, text) to service_role;

-- Máy dùng chung (tablet tại ca…) — không báo "1 máy nhiều tài khoản".
create table if not exists public.app_shared_devices (
  id          uuid primary key default gen_random_uuid(),
  factory_id  uuid not null references public.factories(id) on delete cascade,
  device_id   text not null,
  ten         text not null,
  ghi_chu     text,
  created_by  uuid references auth.users(id),
  created_at  timestamptz not null default now(),
  unique (factory_id, device_id)
);
alter table public.app_shared_devices enable row level security;
drop policy if exists "app_shared_devices_select" on public.app_shared_devices;
create policy "app_shared_devices_select" on public.app_shared_devices
  for select using (factory_id = public.current_profile_factory_id() and public.attendance_can_audit());

create or replace function public.app_shared_device_save(p_device_id text, p_ten text, p_ghi_chu text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_factory uuid := public.current_profile_factory_id();
  v_ten text := nullif(btrim(coalesce(p_ten, '')), '');
begin
  if auth.uid() is null then raise exception 'Chưa đăng nhập.'; end if;
  if not public.attendance_can_audit() then raise exception 'Không có quyền đánh dấu máy dùng chung.'; end if;
  if nullif(btrim(coalesce(p_device_id, '')), '') is null then raise exception 'Thiếu mã máy.'; end if;
  if v_ten is null then raise exception 'Nhập tên máy dùng chung (vd "Tablet ca Mủ tạp").'; end if;
  insert into public.app_shared_devices (factory_id, device_id, ten, ghi_chu, created_by)
  values (v_factory, p_device_id, v_ten, nullif(btrim(coalesce(p_ghi_chu, '')), ''), auth.uid())
  on conflict (factory_id, device_id) do update set ten = excluded.ten, ghi_chu = excluded.ghi_chu;
end $$;
grant execute on function public.app_shared_device_save(text, text, text) to authenticated;

create or replace function public.app_shared_device_delete(p_device_id text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Chưa đăng nhập.'; end if;
  if not public.attendance_can_audit() then raise exception 'Không có quyền bỏ đánh dấu máy dùng chung.'; end if;
  delete from public.app_shared_devices
   where factory_id = public.current_profile_factory_id() and device_id = p_device_id;
end $$;
grant execute on function public.app_shared_device_delete(text) to authenticated;

-- Báo cáo: phiên thiết bị trong khoảng ngày kèm tên người (profiles bị RLS chặn với người không phải admin).
create or replace function public.app_device_audit(p_factory_id uuid, p_from date, p_to date)
returns table (
  user_id uuid, ho_ten text, username text, device_id text, ngay date, first_at timestamptz, last_at timestamptz,
  so_lan integer, ip text, user_agent text, may_dung_chung text
)
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Chưa đăng nhập.'; end if;
  if p_factory_id is distinct from public.current_profile_factory_id() then raise exception 'Sai nhà máy.'; end if;
  if not public.attendance_can_audit() then raise exception 'Không có quyền xem nhật ký thiết bị.'; end if;
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 62 then
    raise exception 'Khoảng ngày không hợp lệ (tối đa 62 ngày).';
  end if;
  return query
    select s.user_id, coalesce(nullif(p.full_name, ''), p.username, '—')::text, p.username::text, s.device_id, s.ngay,
           s.first_at, s.last_at, s.so_lan, s.ip, s.user_agent, sd.ten
      from public.app_device_sessions s
      left join public.profiles p on p.id = s.user_id
      left join public.app_shared_devices sd on sd.factory_id = s.factory_id and sd.device_id = s.device_id
     where s.factory_id = p_factory_id and s.ngay between p_from and p_to
     order by s.ngay, s.device_id, s.first_at;
end $$;
revoke all on function public.app_device_audit(uuid, date, date) from public, anon;
grant execute on function public.app_device_audit(uuid, date, date) to authenticated, service_role;

-- ══════════════ B2. Phân tích thao tác (dồn cuối tháng, nhập trễ) ══════════════
-- Đếm TỪNG thao tác ghi (cùng nguồn với có mặt tự động C3 — attendance_collect_activity 20261214), gom theo
-- (người, ngày thao tác, nguồn). Trễ = ngày thao tác (giờ nhà máy) − ngày nghiệp vụ của chứng từ (âm ⇒ 0); nguồn không
-- có ngày nghiệp vụ (ký số, ghi chú, KPI, duyệt / ghi sổ…) chỉ đếm. Chỉ đọc. Thêm nguồn ở C3 ⇒ thêm ở đây.
create or replace function public.attendance_activity_analysis(p_factory_id uuid, p_from date, p_to date)
returns table (
  profile_id uuid, ho_ten text, staff_id uuid, loai_nhan_su text, department_id uuid,
  ngay date, nguon text, so_thao_tac integer, so_co_ngay_nv integer, tre_1 integer, tre_3 integer, tong_tre integer
)
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Chưa đăng nhập.'; end if;
  if p_factory_id is distinct from public.current_profile_factory_id() then raise exception 'Sai nhà máy.'; end if;
  if not public.attendance_can_audit() then raise exception 'Không có quyền xem phân tích thao tác.'; end if;
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 62 then
    raise exception 'Khoảng ngày không hợp lệ (tối đa 62 ngày).';
  end if;
  return query
  with b as (
    select (p_from::timestamp at time zone 'Asia/Ho_Chi_Minh') as t0,
           ((p_to + 1)::timestamp at time zone 'Asia/Ho_Chi_Minh') as t1
  ),
  raw as (
    select x.created_by::uuid as uid, 'dieu_xe'::text as nguon, x.created_at as luc,
           case when x.ngay ~ '^\d{4}-\d{2}-\d{2}' then left(x.ngay, 10)::date
                when x.ngay ~ '^\d{1,2}/\d{1,2}/\d{4}$' then to_date(x.ngay, 'DD/MM/YYYY') end as ngay_nv
      from public.dispatch_entries x, b where x.factory_id = p_factory_id and x.created_at >= b.t0 and x.created_at < b.t1
    union all
    select x.created_by::uuid, 'san_luong', x.created_at, x.ngay
      from public.production_records x, b where x.factory_id = p_factory_id and x.created_at >= b.t0 and x.created_at < b.t1
    union all
    select lt.created_by::uuid, 'thanh_pham', coalesce(lt.quet_luc, lt.created_at), lt.ngay_nhap
      from public.lot_transactions lt join public.lots l on l.id = lt.lot_id, b
      where l.factory_id = p_factory_id and lt.created_at >= b.t0 and lt.created_at < b.t1 + interval '1 day'
        and coalesce(lt.quet_luc, lt.created_at) >= b.t0 and coalesce(lt.quet_luc, lt.created_at) < b.t1
    union all
    select x.created_by::uuid, 'thanh_pham', x.created_at, null::date
      from public.product_confirm_drafts x, b where x.factory_id = p_factory_id and x.created_at >= b.t0 and x.created_at < b.t1
    union all
    select x.actor_id::uuid, 'thanh_pham', x.created_at, null::date
      from public.lot_admin_edits x, b where x.factory_id = p_factory_id and x.created_at >= b.t0 and x.created_at < b.t1
    union all
    select x.created_by::uuid, 'kiem_nghiem', x.created_at, x.ngay_kn
      from public.qc_results x, b where x.factory_id = p_factory_id and x.created_at >= b.t0 and x.created_at < b.t1
    union all
    select x.created_by::uuid, 'xuat_hang', x.created_at, null::date
      from public.export_orders x, b where x.factory_id = p_factory_id and x.created_at >= b.t0 and x.created_at < b.t1
    union all
    select x.approved_by::uuid, 'xuat_hang', x.approved_at, null::date
      from public.export_orders x, b where x.factory_id = p_factory_id and x.approved_at >= b.t0 and x.approved_at < b.t1
    union all
    select x.created_by::uuid, 'do_nhanh', x.created_at, x.ngay
      from public.quick_measurements x, b where x.factory_id = p_factory_id and x.created_at >= b.t0 and x.created_at < b.t1
    union all
    select x.created_by::uuid, 'bao_tri', x.created_at, x.ngay
      from public.maintenance_records x, b where x.factory_id = p_factory_id and x.created_at >= b.t0 and x.created_at < b.t1
    union all
    select x.created_by::uuid, 'kho', x.created_at, x.document_date
      from public.inventory_documents x, b where x.factory_id = p_factory_id and x.created_at >= b.t0 and x.created_at < b.t1
    union all
    select x.posted_by::uuid, 'kho', x.posted_at, null::date
      from public.inventory_documents x, b where x.factory_id = p_factory_id and x.posted_at >= b.t0 and x.posted_at < b.t1
    union all
    select x.approved_by::uuid, 'kho', x.approved_at, null::date
      from public.inventory_documents x, b where x.factory_id = p_factory_id and x.approved_at >= b.t0 and x.approved_at < b.t1
    union all
    select x.user_id::uuid, 'de_nghi_mua', x.created_at, null::date
      from public.purchase_request_logs x, b where x.factory_id = p_factory_id and x.created_at >= b.t0 and x.created_at < b.t1
    union all
    select x.user_id::uuid, 'ky_so', x.thoi_diem, null::date
      from public.nhat_ky_ky x, b where x.factory_id = p_factory_id and x.thoi_diem >= b.t0 and x.thoi_diem < b.t1
    union all
    select x.user_id::uuid, 'ky_so', x.created_at, null::date
      from public.doc_approval_log x, b where x.factory_id = p_factory_id and x.created_at >= b.t0 and x.created_at < b.t1
    union all
    select x.user_id::uuid, 'iso', x.created_at, null::date
      from public.iso_form_instance_logs x, b where x.factory_id = p_factory_id and x.created_at >= b.t0 and x.created_at < b.t1
    union all
    select x.created_by::uuid, 'ghi_chu', x.created_at, null::date
      from public.operation_notes x, b where x.factory_id = p_factory_id and x.created_at >= b.t0 and x.created_at < b.t1
    union all
    select x.created_by::uuid, 'dong_ho', x.created_at, x.ngay
      from public.tech_norm_meter_readings x, b where x.factory_id = p_factory_id and x.created_at >= b.t0 and x.created_at < b.t1
    union all
    select x.nguoi_thuc_hien_id::uuid, 'kpi', x.created_at, null::date
      from public.kpi_task_logs x, b where x.factory_id = p_factory_id and x.created_at >= b.t0 and x.created_at < b.t1
    union all
    select x.nguoi_cham_id::uuid, 'kpi', coalesce(x.danh_gia_luc, x.created_at), null::date
      from public.kpi_5s_evaluations x, b
      where x.factory_id = p_factory_id and coalesce(x.danh_gia_luc, x.created_at) >= b.t0 and coalesce(x.danh_gia_luc, x.created_at) < b.t1
    union all
    select x.nguoi_cham_id::uuid, 'kpi', x.created_at, x.ngay
      from public.kpi_daily_evaluations x, b where x.factory_id = p_factory_id and x.created_at >= b.t0 and x.created_at < b.t1
    union all
    select x.truc_ca_user_id::uuid, 'diem_danh', x.bat_dau_luc, null::date
      from public.attendance_sheet_sections x, b where x.factory_id = p_factory_id and x.bat_dau_luc >= b.t0 and x.bat_dau_luc < b.t1
  ),
  g as (
    select r.uid, (r.luc at time zone 'Asia/Ho_Chi_Minh')::date as d, r.nguon as ng,
           count(*)::int as n,
           count(r.ngay_nv)::int as n_nv,
           count(*) filter (where (r.luc at time zone 'Asia/Ho_Chi_Minh')::date - r.ngay_nv >= 1)::int as t1c,
           count(*) filter (where (r.luc at time zone 'Asia/Ho_Chi_Minh')::date - r.ngay_nv >= 3)::int as t3c,
           coalesce(sum(greatest((r.luc at time zone 'Asia/Ho_Chi_Minh')::date - r.ngay_nv, 0)), 0)::int as tre
      from raw r where r.uid is not null and r.luc is not null
     group by 1, 2, 3
  )
  select g.uid, coalesce(nullif(p.full_name, ''), p.username, '—')::text, ms.id,
         coalesce(ms.loai_nhan_su, 'nhan_vien')::text, ms.department_id,
         g.d, g.ng, g.n, g.n_nv, g.t1c, g.t3c, g.tre
    from g
    left join public.profiles p on p.id = g.uid
    left join lateral (
      select m.id, m.loai_nhan_su, m.department_id from public.maintenance_staff m
       where m.profile_id = g.uid and m.factory_id = p_factory_id
       order by m.active desc nulls last, (m.loai_nhan_su = 'nhan_vien') desc nulls last limit 1
    ) ms on true
   order by g.d, g.uid, g.ng;
end $$;
revoke all on function public.attendance_activity_analysis(uuid, date, date) from public, anon;
grant execute on function public.attendance_activity_analysis(uuid, date, date) to authenticated, service_role;


-- ══════════════ B3. Độ khó việc KPI (Dễ 1 · Vừa 2 · Khó 3) ══════════════
-- A = Σ(tiến độ × độ khó) / Σ độ khó; B = Σ độ khó việc đúng hạn / Σ độ khó việc đã đến hạn × 100. Việc cũ = 1 ⇒ điểm
-- không đổi. Tháng đã khoá sổ không tính lại. Mọi CREATE OR REPLACE kpi_compute_monthly_scores /
-- kpi_ensure_today_task_instances về sau chép từ file này.
alter table public.kpi_tasks add column if not exists do_kho smallint not null default 1;
alter table public.kpi_task_templates add column if not exists do_kho smallint not null default 1;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'kpi_tasks_do_kho_check') then
    alter table public.kpi_tasks add constraint kpi_tasks_do_kho_check check (do_kho in (1, 2, 3));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'kpi_task_templates_do_kho_check') then
    alter table public.kpi_task_templates add constraint kpi_task_templates_do_kho_check check (do_kho in (1, 2, 3));
  end if;
end $$;

-- Sinh việc định kỳ: chép 20260821, chỉ thêm do_kho vào câu INSERT kpi_tasks.
CREATE OR REPLACE FUNCTION public.kpi_ensure_today_task_instances(p_factory_id UUID)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_today DATE := CURRENT_DATE;
  v_dow INTEGER := EXTRACT(ISODOW FROM CURRENT_DATE)::INTEGER;
  v_dom INTEGER := EXTRACT(DAY FROM CURRENT_DATE)::INTEGER;
  v_tpl RECORD;
  v_final_user UUID;
  v_group_of_final UUID;
  v_phan_loai TEXT;
  v_prefix TEXT;
  v_seq INTEGER;
  v_ma TEXT;
  v_task_id UUID;
  v_created INTEGER := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN 0;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles WHERE id = v_uid AND factory_id = p_factory_id AND status = 'active'
  ) THEN
    RETURN 0;
  END IF;

  v_prefix := 'CV-' || to_char(v_today, 'DDMMYY');

  FOR v_tpl IN
    SELECT * FROM public.kpi_task_templates
    WHERE factory_id = p_factory_id AND is_active = true
      AND (
        (cadence_type = 'weekday' AND v_dow = ANY(apply_weekdays))
        OR (
          cadence_type = 'interval'
          AND anchor_date IS NOT NULL AND interval_days IS NOT NULL
          AND v_today >= anchor_date
          AND MOD((v_today - anchor_date), interval_days) = 0
        )
        OR (
          cadence_type = 'day_of_month'
          AND days_of_month IS NOT NULL
          AND v_dom = ANY(days_of_month)
        )
      )
  LOOP
    IF EXISTS (SELECT 1 FROM public.kpi_tasks WHERE template_id = v_tpl.id AND ngay_giao = v_today) THEN
      CONTINUE;
    END IF;

    -- Nếu template này đang có bất kỳ instance nào còn mở (chưa hoàn thành/chưa hủy, bất kể
    -- sinh ngày nào trước đó) thì không sinh thêm — tránh chồng chất task trùng lặp.
    IF EXISTS (
      SELECT 1 FROM public.kpi_tasks
      WHERE template_id = v_tpl.id AND trang_thai NOT IN ('hoan_thanh', 'huy')
    ) THEN
      CONTINUE;
    END IF;

    -- Resolve người thay thế tạm thời — ưu tiên dòng khớp đúng template_id cụ thể hơn dòng
    -- NULL (áp dụng chung mọi việc định kỳ của người đó). CHỈ tôn trọng đăng ký ĐÃ DUYỆT.
    SELECT substitute_user_id INTO v_final_user
    FROM public.kpi_user_substitutions
    WHERE original_user_id = v_tpl.assigned_user_id
      AND factory_id = p_factory_id
      AND trang_thai = 'da_duyet'
      AND tu_ngay <= v_today AND den_ngay >= v_today
      AND (template_id IS NULL OR template_id = v_tpl.id)
    ORDER BY (template_id IS NOT NULL) DESC
    LIMIT 1;

    IF v_final_user IS NULL THEN
      v_final_user := v_tpl.assigned_user_id;
    END IF;

    IF v_tpl.muc_tieu_so_luong IS NOT NULL THEN
      -- Việc mục tiêu số lượng: người được giao luôn là 'chinh' — mirror đúng quy tắc
      -- createKpiTask() (kpi-tasks.ts) khi giao tay 1 người kèm mục tiêu số lượng.
      v_phan_loai := 'chinh';
    ELSE
      -- phan_loai (chính/choàng) theo nhóm CHÍNH hiện tại của người CUỐI CÙNG nhận việc (người
      -- thay thế nếu có — đúng người thực sự làm việc hôm nay).
      SELECT pgm.group_id INTO v_group_of_final
      FROM public.maintenance_staff ms
      JOIN public.personnel_group_members pgm ON pgm.staff_id = ms.id AND pgm.is_primary = true
      WHERE ms.profile_id = v_final_user AND ms.factory_id = p_factory_id
      LIMIT 1;

      v_phan_loai := CASE WHEN v_group_of_final IS NOT NULL AND v_group_of_final = v_tpl.group_id THEN 'chinh' ELSE 'choang' END;
    END IF;

    SELECT count(*) INTO v_seq FROM public.kpi_tasks
      WHERE factory_id = p_factory_id AND ma_cong_viec LIKE v_prefix || '/%';
    v_ma := v_prefix || '/' || lpad((v_seq + 1)::text, 3, '0');

    INSERT INTO public.kpi_tasks (
      factory_id, ma_cong_viec, tieu_de, mo_ta, nguoi_giao_id, ngay_giao, han_hoan_thanh,
      yeu_cau_bao_cao, template_id, phong_ban_id, module_code, muc_tieu_so_luong, kpi_5s_location_id, do_kho
    ) VALUES (
      p_factory_id, v_ma, v_tpl.tieu_de, v_tpl.mo_ta, v_tpl.created_by, v_today,
      (v_today + v_tpl.gio_han)::timestamptz, v_tpl.yeu_cau_bao_cao, v_tpl.id, v_tpl.phong_ban_id,
      v_tpl.module_code, v_tpl.muc_tieu_so_luong, v_tpl.kpi_5s_location_id, COALESCE(v_tpl.do_kho, 1)
    )
    RETURNING id INTO v_task_id;

    INSERT INTO public.kpi_task_members (task_id, factory_id, user_id, phan_loai)
      VALUES (v_task_id, p_factory_id, v_final_user, v_phan_loai);

    v_created := v_created + 1;
  END LOOP;

  RETURN v_created;
END;
$$;

REVOKE ALL ON FUNCTION public.kpi_ensure_today_task_instances(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.kpi_ensure_today_task_instances(UUID) TO authenticated;

-- Tính điểm tháng: chép 20261224, chỉ đổi a_data / b_data (trọng số độ khó) + chi_tiet.do_kho.
CREATE OR REPLACE FUNCTION public.kpi_compute_monthly_scores(
  p_factory_id UUID,
  p_nam INTEGER,
  p_thang INTEGER
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_month_start DATE;
  v_month_end DATE;
  v_cutoff TIMESTAMPTZ;
  v_today DATE := (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
  v_affected INTEGER := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Chưa đăng nhập.';
  END IF;
  IF NOT public.current_profile_has_permission('kpi.manage_config') THEN
    RAISE EXCEPTION 'Bạn không có quyền tính điểm KPI tháng.';
  END IF;
  -- C5: lõi đồng bộ chấm công không kiểm quyền ⇒ bắt buộc đúng nhà máy của người bấm.
  IF p_factory_id IS DISTINCT FROM public.current_profile_factory_id() THEN
    RAISE EXCEPTION 'Sai nhà máy.';
  END IF;
  IF p_thang < 1 OR p_thang > 12 THEN
    RAISE EXCEPTION 'Tháng không hợp lệ: %', p_thang;
  END IF;

  v_month_start := make_date(p_nam, p_thang, 1);
  v_month_end := (v_month_start + INTERVAL '1 month' - INTERVAL '1 day')::date;
  v_cutoff := LEAST(now(), (v_month_end + 1)::timestamptz);

  -- C5: đồng bộ "Có mặt tự động" của tháng + xét lại chuỗi sổ phép năm trước khi đọc ngày công.
  IF v_month_start <= v_today THEN
    PERFORM public.attendance_sync_auto_internal(p_factory_id, v_month_start, LEAST(v_month_end, v_today));
  END IF;
  PERFORM public.attendance_leave_recompute_internal(p_factory_id, p_nam, NULL, v_uid);

  -- B: cột của hàm tổng hợp đã đổi ⇒ dựng lại bảng tạm mỗi lần (không IF NOT EXISTS).
  DROP TABLE IF EXISTS _kpi_att;
  CREATE TEMP TABLE _kpi_att ON COMMIT DROP AS
    SELECT * FROM public.kpi_attendance_summary_internal(p_factory_id, p_nam, p_thang);

  WITH a_data AS (
    -- C8 B3: bình quân có trọng số theo độ khó (Dễ 1 · Vừa 2 · Khó 3).
    SELECT tm.user_id,
      SUM(COALESCE(tm.tien_do_nghiem_thu, tm.tien_do) * COALESCE(t.do_kho, 1))::numeric
        / NULLIF(SUM(COALESCE(t.do_kho, 1)), 0) AS diem_hoan_thanh,
      COUNT(*) AS so_task
    FROM public.kpi_task_members tm
    JOIN public.kpi_tasks t ON t.id = tm.task_id
    WHERE t.factory_id = p_factory_id
      AND tm.is_active = true
      AND t.ngay_giao BETWEEN v_month_start AND v_month_end
    GROUP BY tm.user_id
  ),
  b_data AS (
    SELECT tm.user_id,
      -- C8 B3: đếm theo trọng số độ khó.
      COALESCE(SUM(COALESCE(t.do_kho, 1)) FILTER (WHERE tm.da_nop_luc IS NOT NULL AND tm.da_nop_luc <= t.han_hoan_thanh), 0) AS dung_han,
      SUM(COALESCE(t.do_kho, 1)) AS tong_da_den_han
    FROM public.kpi_task_members tm
    JOIN public.kpi_tasks t ON t.id = tm.task_id
    WHERE t.factory_id = p_factory_id
      AND tm.is_active = true
      AND t.ngay_giao BETWEEN v_month_start AND v_month_end
      AND t.han_hoan_thanh <= v_cutoff
    GROUP BY tm.user_id
  ),
  c_data AS (
    SELECT e.nguoi_don_id AS user_id,
      AVG(CASE e.ket_qua WHEN 'dat' THEN 100 WHEN 'tuong_doi' THEN 50 ELSE 0 END) AS diem_5s,
      COUNT(*) AS so_lan_cham
    FROM public.kpi_5s_evaluations e
    WHERE e.factory_id = p_factory_id
      AND e.tuan_bat_dau BETWEEN v_month_start AND v_month_end
    GROUP BY e.nguoi_don_id
  ),
  eval_pct AS (
    SELECT de.id AS evaluation_id, de.user_id, de.ngay, de.loai,
      COALESCE(
        (SELECT AVG(CASE it.ket_qua WHEN 'dat' THEN 1.0 WHEN 'tuong_doi' THEN 0.5 ELSE 0 END)
         FROM public.kpi_daily_evaluation_items it WHERE it.evaluation_id = de.id),
        0
      ) AS pct
    FROM public.kpi_daily_evaluations de
    WHERE de.factory_id = p_factory_id AND de.ngay BETWEEN v_month_start AND v_month_end
  ),
  chinh_days AS (
    SELECT user_id, ngay, pct AS chinh_pct FROM eval_pct WHERE loai = 'chinh'
  ),
  choang_days AS (
    SELECT user_id, ngay, SUM(pct * 5) AS choang_sum, COUNT(*) AS choang_count
    FROM eval_pct WHERE loai = 'choang'
    GROUP BY user_id, ngay
  ),
  day_scores AS (
    SELECT
      c.user_id,
      c.ngay,
      (c.chinh_pct * 10) + COALESCE(ch.choang_sum, 0) AS diem_ngay,
      10 + COALESCE(ch.choang_count, 0) * 5 AS max_ngay
    FROM chinh_days c
    LEFT JOIN choang_days ch ON ch.user_id = c.user_id AND ch.ngay = c.ngay
  ),
  d_data AS (
    SELECT user_id,
      AVG((diem_ngay / NULLIF(max_ngay, 0)) * 100) AS diem_chuyen_mon,
      COUNT(*) AS so_ngay_co_cham
    FROM day_scores
    GROUP BY user_id
  ),
  weight_row AS (
    SELECT DISTINCT ON (p.id) p.id AS user_id,
      COALESCE(w_group.trong_so_hoan_thanh, w_default.trong_so_hoan_thanh, 30) AS w_a,
      COALESCE(w_group.trong_so_dung_han, w_default.trong_so_dung_han, 25) AS w_b,
      COALESCE(w_group.trong_so_5s, w_default.trong_so_5s, 20) AS w_c,
      COALESCE(w_group.trong_so_chuyen_mon, w_default.trong_so_chuyen_mon, 25) AS w_d
    FROM public.profiles p
    LEFT JOIN public.maintenance_staff ms ON ms.profile_id = p.id AND ms.factory_id = p_factory_id
    LEFT JOIN public.personnel_group_members pgm ON pgm.staff_id = ms.id AND pgm.is_primary = true
    LEFT JOIN public.kpi_score_weights w_group ON w_group.factory_id = p_factory_id AND w_group.group_id = pgm.group_id
    LEFT JOIN public.kpi_score_weights w_default ON w_default.factory_id = p_factory_id AND w_default.group_id IS NULL
    WHERE p.factory_id = p_factory_id AND p.status = 'active'
    ORDER BY p.id, (w_group.id IS NOT NULL) DESC
  ),
  final_calc AS (
    SELECT
      wr.user_id,
      a.diem_hoan_thanh AS diem_hoan_thanh,
      COALESCE(a.so_task, 0) > 0 AS has_a,
      CASE WHEN b.tong_da_den_han > 0 THEN (b.dung_han::numeric / b.tong_da_den_han) * 100 ELSE NULL END AS diem_dung_han,
      COALESCE(b.tong_da_den_han, 0) > 0 AS has_b,
      c.diem_5s AS diem_5s,
      COALESCE(c.so_lan_cham, 0) > 0 AS has_c,
      d.diem_chuyen_mon AS diem_chuyen_mon,
      COALESCE(d.so_ngay_co_cham, 0) > 0 AS has_d,
      COALESCE(d.so_ngay_co_cham, 0) AS so_ngay_co_cham,
      wr.w_a, wr.w_b, wr.w_c, wr.w_d,
      att.loai AS att_loai, COALESCE(att.khong_tron, false) AS khong_tron, att.tam_tinh,
      att.so_ngay_lich, att.tua_chuan, att.cong_chuan, att.muc_phat,
      att.co_mat, att.co_mat_tu_dong, att.co_mat_truc_ca, att.co_mat_cham_tay,
      att.phep_thuong_bu, att.co_phep, att.khong_phep, att.nghi_tua, att.chua_ghi_nhan,
      att.khong_xet, COALESCE(att.he_so, 1.000) AS he_so_att,
      att.tua_nguon, att.tua_ly_do, COALESCE(att.ngay_chuyen_can, 0) AS ngay_chuyen_can
    FROM weight_row wr
    LEFT JOIN a_data a ON a.user_id = wr.user_id
    LEFT JOIN b_data b ON b.user_id = wr.user_id
    LEFT JOIN c_data c ON c.user_id = wr.user_id
    LEFT JOIN d_data d ON d.user_id = wr.user_id
    LEFT JOIN _kpi_att att ON att.profile_id = wr.user_id
  ),
  scored AS (
    SELECT
      fc.*,
      fc.he_so_att AS he_so_chuyen_can,
      CASE WHEN fc.has_a THEN fc.w_a ELSE 0 END AS w_a_eff,
      CASE WHEN fc.has_b THEN fc.w_b ELSE 0 END AS w_b_eff,
      CASE WHEN fc.has_c THEN fc.w_c ELSE 0 END AS w_c_eff,
      CASE WHEN fc.has_d THEN fc.w_d ELSE 0 END AS w_d_eff
    FROM final_calc fc
  ),
  scored2 AS (
    SELECT s.*, (s.w_a_eff + s.w_b_eff + s.w_c_eff + s.w_d_eff) AS w_sum_eff FROM scored s
  ),
  upserted AS (
    INSERT INTO public.kpi_monthly_scores (
      factory_id, user_id, nam, thang,
      diem_hoan_thanh, diem_dung_han, diem_5s, diem_chuyen_mon,
      he_so_chuyen_can, so_ngay_co_cham, diem_tong, chi_tiet, trang_thai
    )
    SELECT
      p_factory_id, s.user_id, p_nam, p_thang,
      round(s.diem_hoan_thanh, 1),
      round(s.diem_dung_han, 1),
      round(s.diem_5s, 1),
      round(s.diem_chuyen_mon, 1),
      round(s.he_so_chuyen_can, 3),
      s.so_ngay_co_cham,
      round(
        ( COALESCE(s.diem_hoan_thanh, 0) * s.w_a_eff
        + COALESCE(s.diem_dung_han, 0)   * s.w_b_eff
        + COALESCE(s.diem_5s, 0)         * s.w_c_eff
        + COALESCE(s.diem_chuyen_mon, 0) * s.w_d_eff )
        / s.w_sum_eff * s.he_so_chuyen_can,
        1
      ),
      jsonb_build_object(
        'a', round(s.diem_hoan_thanh, 1), 'b', round(s.diem_dung_han, 1),
        'c', round(s.diem_5s, 1), 'd', round(s.diem_chuyen_mon, 1),
        'trong_so', jsonb_build_object('a', s.w_a, 'b', s.w_b, 'c', s.w_c, 'd', s.w_d),
        'trong_so_hieu_luc', jsonb_build_object('a', s.w_a_eff, 'b', s.w_b_eff, 'c', s.w_c_eff, 'd', s.w_d_eff),
        'co_du_lieu', jsonb_build_object('a', s.has_a, 'b', s.has_b, 'c', s.has_c, 'd', s.has_d),
        'he_so_chuyen_can', round(s.he_so_chuyen_can, 3),
        'so_ngay_co_cham', s.so_ngay_co_cham, 'ngay_chuan', s.cong_chuan,
        'cong_thuc_version', 2, 'do_kho', true,
        'chuyen_can', jsonb_build_object(
          'loai', s.att_loai, 'khong_xet', s.khong_xet, 'tam_tinh', s.tam_tinh,
          'so_ngay_lich', s.so_ngay_lich, 'tua_chuan', s.tua_chuan, 'cong_chuan', s.cong_chuan,
          'muc_phat', s.muc_phat, 'co_mat', s.co_mat, 'co_mat_tu_dong', s.co_mat_tu_dong,
          'co_mat_truc_ca', s.co_mat_truc_ca, 'co_mat_cham_tay', s.co_mat_cham_tay,
          'phep_thuong_bu', s.phep_thuong_bu, 'co_phep', s.co_phep, 'khong_phep', s.khong_phep,
          'nghi_tua', s.nghi_tua, 'chua_ghi_nhan', s.chua_ghi_nhan,
          'tua_nguon', s.tua_nguon, 'tua_ly_do', s.tua_ly_do, 'ngay_chuyen_can', s.ngay_chuyen_can
        )
      ),
      'nhap'
    FROM scored2 s
    WHERE s.w_sum_eff > 0
      AND NOT s.khong_tron
    ON CONFLICT (factory_id, user_id, nam, thang)
    DO UPDATE SET
      diem_hoan_thanh = EXCLUDED.diem_hoan_thanh,
      diem_dung_han = EXCLUDED.diem_dung_han,
      diem_5s = EXCLUDED.diem_5s,
      diem_chuyen_mon = EXCLUDED.diem_chuyen_mon,
      he_so_chuyen_can = EXCLUDED.he_so_chuyen_can,
      so_ngay_co_cham = EXCLUDED.so_ngay_co_cham,
      diem_tong = EXCLUDED.diem_tong,
      chi_tiet = EXCLUDED.chi_tiet,
      updated_at = now()
    WHERE public.kpi_monthly_scores.trang_thai <> 'da_khoa'
    RETURNING 1
  )
  SELECT count(*) INTO v_affected FROM upserted;

  DELETE FROM public.kpi_monthly_scores ms
  WHERE ms.factory_id = p_factory_id
    AND ms.nam = p_nam
    AND ms.thang = p_thang
    AND ms.trang_thai <> 'da_khoa'
    AND (
      EXISTS (SELECT 1 FROM _kpi_att att WHERE att.profile_id = ms.user_id AND att.khong_tron)
      OR (
        NOT EXISTS (
          SELECT 1 FROM public.kpi_task_members tm
          JOIN public.kpi_tasks t ON t.id = tm.task_id
          WHERE tm.user_id = ms.user_id AND t.factory_id = p_factory_id AND tm.is_active = true
            AND t.ngay_giao BETWEEN v_month_start AND v_month_end
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.kpi_5s_evaluations e
          WHERE e.nguoi_don_id = ms.user_id AND e.factory_id = p_factory_id
            AND e.tuan_bat_dau BETWEEN v_month_start AND v_month_end
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.kpi_daily_evaluations de
          WHERE de.user_id = ms.user_id AND de.factory_id = p_factory_id
            AND de.ngay BETWEEN v_month_start AND v_month_end
        )
      )
    );

  RETURN v_affected;
END;
$$;

REVOKE ALL ON FUNCTION public.kpi_compute_monthly_scores(UUID, INTEGER, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.kpi_compute_monthly_scores(UUID, INTEGER, INTEGER) TO authenticated;
