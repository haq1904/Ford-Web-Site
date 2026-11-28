-- Proposed only: apply after checking existing data and testing on an isolated database.
-- Per-row revision makes If-Match atomic and independent of timestamp precision.
alter table public.vehicle_models add column version bigint not null default 1;
alter table public.vehicle_variants add column version bigint not null default 1;
alter table public.colors add column version bigint not null default 1;
alter table public.variant_colors add column version bigint not null default 1;
create function public.vehicle_catalog_increment_version() returns trigger language plpgsql set search_path = '' as $$
begin new.version = old.version + 1; return new; end; $$;
revoke all on function public.vehicle_catalog_increment_version() from public, anon, authenticated;
create trigger catalog_version before update on public.vehicle_models for each row execute function public.vehicle_catalog_increment_version();
create trigger catalog_version before update on public.vehicle_variants for each row execute function public.vehicle_catalog_increment_version();
create trigger catalog_version before update on public.colors for each row execute function public.vehicle_catalog_increment_version();
create trigger catalog_version before update on public.variant_colors for each row execute function public.vehicle_catalog_increment_version();
create index vehicle_variants_model_id_catalog_idx on public.vehicle_variants (model_id);
create index variant_colors_color_id_catalog_idx on public.variant_colors (color_id);
