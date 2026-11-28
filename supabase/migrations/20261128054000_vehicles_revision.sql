-- Proposed only: reconcile migration history and test on isolated DB first.
alter table public.vehicles add column version bigint not null default 1;
alter table public.vehicle_batches add column version bigint not null default 1;
create function public.vehicle_increment_version() returns trigger language plpgsql set search_path = '' as $$
begin new.version = old.version + 1; return new; end; $$;
revoke all on function public.vehicle_increment_version() from public, anon, authenticated;
create trigger vehicle_version before update on public.vehicles for each row execute function public.vehicle_increment_version();
create trigger vehicle_batch_version before update on public.vehicle_batches for each row execute function public.vehicle_increment_version();
