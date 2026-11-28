-- Proposed only; apply after reconciling migration order in an isolated test database.
alter table public.payment_requests add column version bigint not null default 1;
create function public.payment_increment_version() returns trigger language plpgsql set search_path = '' as $$
begin new.version = old.version + 1; return new; end; $$;
revoke all on function public.payment_increment_version() from public, anon, authenticated;
create trigger payment_version before update on public.payment_requests for each row execute function public.payment_increment_version();
create index payment_requests_order_created_idx on public.payment_requests (order_id, created_at desc);
create index payment_confirmations_request_idx on public.payment_confirmations (payment_request_id, decided_at);
