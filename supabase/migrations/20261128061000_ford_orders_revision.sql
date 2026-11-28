-- Optimistic locking revision column and trigger for ford_order_requests.
alter table public.ford_order_requests add column version bigint not null default 1;

create function public.ford_order_requests_increment_version()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.version = old.version + 1;
  return new;
end;
$$;

revoke all on function public.ford_order_requests_increment_version() from public, anon, authenticated;

create trigger ford_order_requests_revision
before update on public.ford_order_requests
for each row
execute function public.ford_order_requests_increment_version();
