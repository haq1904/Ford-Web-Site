-- Proposed only: coordinate with shared versioning strategy before application.
alter table public.customers add column version bigint not null default 1;
create function public.customer_increment_version() returns trigger language plpgsql set search_path = '' as $$
begin new.version = old.version + 1; return new; end; $$;
revoke all on function public.customer_increment_version() from public, anon, authenticated;
create trigger customer_version before update on public.customers for each row execute function public.customer_increment_version();
