-- Proposed only: inspect existing data and test on an isolated database before applying.
alter table public.bank_loans add column version bigint not null default 1;
alter table public.invoice_requests add column version bigint not null default 1;
create function public.finance_increment_version() returns trigger language plpgsql set search_path = '' as $$
begin new.version = old.version + 1; return new; end; $$;
revoke all on function public.finance_increment_version() from public, anon, authenticated;
create trigger loan_version before update on public.bank_loans for each row execute function public.finance_increment_version();
create trigger invoice_request_version before update on public.invoice_requests for each row execute function public.finance_increment_version();
create index invoice_requests_order_created_idx on public.invoice_requests (order_id,created_at desc);
create index invoices_order_created_idx on public.invoices (order_id,created_at desc);
