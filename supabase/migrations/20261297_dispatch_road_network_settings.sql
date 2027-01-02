-- Cấu hình mạng lưới đường xe tải, lộ trình mẫu (route_templates) & ảnh Nhà đội theo từng nhà máy.
-- Idempotent: chạy lại nhiều lần an toàn.

begin;

create table if not exists public.dispatch_road_settings (
  factory_id uuid primary key references public.factories(id) on delete cascade,
  road_config jsonb not null default '{}'::jsonb,
  route_templates jsonb not null default '{}'::jsonb,
  house_photos jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid
);

alter table public.dispatch_road_settings enable row level security;

drop policy if exists dispatch_road_settings_select on public.dispatch_road_settings;
drop policy if exists dispatch_road_settings_insert on public.dispatch_road_settings;
drop policy if exists dispatch_road_settings_update on public.dispatch_road_settings;

create policy dispatch_road_settings_select
  on public.dispatch_road_settings
  for select
  to authenticated
  using (
    factory_id = (select public.current_profile_factory_id())
    and coalesce((select public.current_profile_role()), '') <> 'customer'
  );

create policy dispatch_road_settings_insert
  on public.dispatch_road_settings
  for insert
  to authenticated
  with check (
    factory_id = (select public.current_profile_factory_id())
    and coalesce((select public.current_profile_role()), '') <> 'customer'
  );

create policy dispatch_road_settings_update
  on public.dispatch_road_settings
  for update
  to authenticated
  using (
    factory_id = (select public.current_profile_factory_id())
    and coalesce((select public.current_profile_role()), '') <> 'customer'
  )
  with check (
    factory_id = (select public.current_profile_factory_id())
    and coalesce((select public.current_profile_role()), '') <> 'customer'
  );

commit;
