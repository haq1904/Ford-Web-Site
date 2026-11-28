-- Proposed only; reconcile with other revision migrations before applying.
alter table public.sales_orders add column version bigint not null default 1;
alter table public.order_items add column version bigint not null default 1;
create function public.orders_increment_version() returns trigger language plpgsql set search_path = '' as $$
begin new.version = old.version + 1; return new; end; $$;
revoke all on function public.orders_increment_version() from public, anon, authenticated;
create trigger sales_order_version before update on public.sales_orders for each row execute function public.orders_increment_version();
create trigger order_item_version before update on public.order_items for each row execute function public.orders_increment_version();
