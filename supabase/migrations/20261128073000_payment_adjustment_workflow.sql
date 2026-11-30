-- Apply only after 20261128053000_payment_revision.sql and
-- 20261128072000_one_active_allocation_per_order.sql.
-- This migration enables the approved payment-adjustment workflow. Do not apply
-- it independently of the corresponding runtime deployment.
-- Legacy settled rows have no reliable settlement timestamp in the old schema.
-- Stop for reconciliation rather than silently assigning them to a reporting period.
do $$
begin
  if exists (
    select 1 from public.payment_adjustments
    where status is null or status not in ('pending','approved','rejected','settled')
       or adjustment_type is null or adjustment_type not in ('refund','internal_allocation')
       or status = 'settled'
  ) then
    raise exception 'Legacy payment adjustments require reconciliation before this migration; see payments README';
  end if;
end;
$$;
alter table public.payment_adjustments add column version bigint not null default 1;
alter table public.payment_adjustments add column decision_reason text;
alter table public.payment_adjustments add column decided_at timestamptz;
alter table public.payment_adjustments add column settled_at timestamptz;

create function public.payment_adjustment_increment_version() returns trigger language plpgsql set search_path = '' as $$
begin new.version = old.version + 1; return new; end; $$;
revoke all on function public.payment_adjustment_increment_version() from public, anon, authenticated;
create trigger payment_adjustment_version before update on public.payment_adjustments for each row execute function public.payment_adjustment_increment_version();

alter table public.payment_adjustments add constraint payment_adjustments_type_check check (adjustment_type in ('refund','internal_allocation'));
alter table public.payment_adjustments add constraint payment_adjustments_status_check check (status in ('pending','approved','rejected','settled'));
alter table public.payment_adjustments add constraint payment_adjustments_settlement_check check (
  (status = 'settled' and settled_at is not null and accountant_id is not null)
  or (status <> 'settled' and settled_at is null)
);
create index payment_adjustments_request_status_idx on public.payment_adjustments (payment_request_id,status,created_at);
create index payment_adjustments_settled_refund_idx on public.payment_adjustments (settled_at) where status='settled' and adjustment_type='refund';
