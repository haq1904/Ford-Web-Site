-- Prepare a distinct internal vehicle code without inventing codes for existing vehicles.
-- Exact-value uniqueness only; normalization and import rules remain to be confirmed.
alter table public.vehicles add column internal_code text;
alter table public.vehicles add constraint vehicles_internal_code_not_blank
  check (internal_code is null or length(btrim(internal_code)) > 0);
create unique index vehicles_internal_code_unique on public.vehicles (internal_code)
  where internal_code is not null;
