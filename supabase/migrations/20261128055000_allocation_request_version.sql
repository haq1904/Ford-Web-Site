-- Proposed only. Reconcile migration order with foundation and other modules.
alter table public.allocation_requests add column version bigint not null default 1;
create function public.allocation_request_increment_version() returns trigger language plpgsql set search_path = '' as $$
begin new.version = old.version + 1; return new; end; $$;
revoke all on function public.allocation_request_increment_version() from public, anon, authenticated;
create trigger allocation_request_version before update on public.allocation_requests for each row execute function public.allocation_request_increment_version();
