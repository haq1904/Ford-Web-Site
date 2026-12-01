-- Additive storage only. Runtime transitions and cross-table vehicle locking must
-- be implemented before these tables can be used for the new workflow.
create table public.vehicle_holds (
  id uuid primary key default gen_random_uuid(),
  vehicle_id uuid not null references public.vehicles(id),
  sale_id uuid not null references public.users(id),
  order_id uuid references public.sales_orders(id),
  started_at timestamptz not null default now(),
  expires_at timestamptz not null,
  ended_at timestamptz,
  end_reason text,
  check (expires_at > started_at),
  check (ended_at is null or ended_at >= started_at)
);
create unique index vehicle_holds_one_open_per_vehicle on public.vehicle_holds(vehicle_id) where ended_at is null;
create index vehicle_holds_order_idx on public.vehicle_holds(order_id);
alter table public.vehicle_holds enable row level security;
revoke all on public.vehicle_holds from public, anon, authenticated;

create table public.order_approval_steps (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.sales_orders(id),
  step_no smallint not null check (step_no between 1 and 3),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  decided_by uuid references public.users(id),
  decided_at timestamptz,
  reason text,
  created_at timestamptz not null default now(),
  unique (order_id, step_no),
  check ((status = 'pending' and decided_by is null and decided_at is null) or
         (status <> 'pending' and decided_by is not null and decided_at is not null)),
  check (status <> 'rejected' or (reason is not null and length(btrim(reason)) > 0))
);
alter table public.order_approval_steps enable row level security;
revoke all on public.order_approval_steps from public, anon, authenticated;

alter table public.sales_orders add column submitted_at timestamptz;
alter table public.sales_orders add column cancelled_at timestamptz;
alter table public.sales_orders add column cancel_reason text;
alter table public.sales_orders add column deleted_at timestamptz;
alter table public.sales_orders add column deleted_by uuid references public.users(id);
alter table public.sales_orders add column completed_at timestamptz;
alter table public.sales_orders add column locked_at timestamptz;
