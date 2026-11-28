-- Proposed; coordinate ordering and test on development database first.
alter table public.deals add column version bigint not null default 1;
create function public.deal_increment_version() returns trigger language plpgsql set search_path = '' as $$
begin new.version = old.version + 1; return new; end; $$;
revoke all on function public.deal_increment_version() from public, anon, authenticated;
create trigger deal_version before update on public.deals for each row execute function public.deal_increment_version();
create index deals_assigned_created_idx on public.deals (assigned_sale_id, created_at desc);
create index deals_contact_phone_idx on public.deals (contact_phone);
