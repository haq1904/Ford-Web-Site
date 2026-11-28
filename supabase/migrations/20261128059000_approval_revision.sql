-- Proposed: reconcile order and existing data; test on an isolated database first.
alter table public.approval_requests add column version bigint not null default 1;
create function public.approval_increment_version() returns trigger language plpgsql set search_path = '' as $$
begin new.version = old.version + 1; return new; end; $$;
revoke all on function public.approval_increment_version() from public, anon, authenticated;
create trigger approval_version before update on public.approval_requests for each row execute function public.approval_increment_version();
create index approval_requests_requested_created_idx on public.approval_requests(requested_by,created_at desc);
create index approval_requests_order_idx on public.approval_requests(order_id);
create index approval_requests_deal_idx on public.approval_requests(deal_id);
