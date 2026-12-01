-- Additive workflow storage. Runtime must enforce transitions, permissions,
-- cross-table vehicle locking and monetary reconciliation transactionally.
create table public.vehicle_proposals (
  id uuid primary key default gen_random_uuid(),
  vehicle_id uuid not null references public.vehicles(id),
  order_id uuid not null references public.sales_orders(id),
  status text not null default 'pending' check (status in ('pending','exception_pending','approved','rejected','cancelled')),
  proposed_at timestamptz not null default now(),
  processed_by uuid references public.users(id),
  processed_at timestamptz,
  reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index vehicle_proposals_one_open_vehicle on public.vehicle_proposals(vehicle_id) where status in ('pending','exception_pending');
create unique index vehicle_proposals_one_open_order on public.vehicle_proposals(order_id) where status in ('pending','exception_pending');
create index vehicle_proposals_order_idx on public.vehicle_proposals(order_id,proposed_at);
alter table public.vehicle_proposals enable row level security;
revoke all on public.vehicle_proposals from public, anon, authenticated;
create trigger vehicle_proposals_updated_at before update on public.vehicle_proposals for each row execute function public.set_updated_at();

create table public.vehicle_proposal_exceptions (
  id uuid primary key default gen_random_uuid(),
  proposal_id uuid not null references public.vehicle_proposals(id),
  target_order_id uuid not null references public.sales_orders(id),
  requested_by uuid not null references public.users(id),
  reason text not null check (length(btrim(reason)) > 0),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  decided_by uuid references public.users(id),
  decided_at timestamptz,
  decision_reason text,
  created_at timestamptz not null default now(),
  check ((status='pending' and decided_by is null and decided_at is null) or (status <> 'pending' and decided_by is not null and decided_at is not null)),
  check (status <> 'rejected' or (decision_reason is not null and length(btrim(decision_reason)) > 0))
);
create unique index vehicle_proposal_exceptions_one_pending on public.vehicle_proposal_exceptions(proposal_id) where status='pending';
alter table public.vehicle_proposal_exceptions enable row level security;
revoke all on public.vehicle_proposal_exceptions from public, anon, authenticated;

create table public.refund_requests (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.sales_orders(id),
  requested_by uuid not null references public.users(id),
  reason text not null check (length(btrim(reason)) > 0),
  amount numeric(18,2) not null check (amount > 0),
  status text not null default 'pending' check (status in ('pending','approved','rejected','completed')),
  decided_by uuid references public.users(id),
  decided_at timestamptz,
  decision_reason text,
  completed_by uuid references public.users(id),
  completed_at timestamptz,
  evidence_file_id uuid references public.stored_files(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status='pending' and decided_by is null and decided_at is null) or (status <> 'pending' and decided_by is not null and decided_at is not null)),
  check (status <> 'rejected' or (decision_reason is not null and length(btrim(decision_reason)) > 0)),
  check ((status='completed' and completed_by is not null and completed_at is not null and evidence_file_id is not null) or (status <> 'completed' and completed_by is null and completed_at is null))
);
create unique index refund_requests_one_open_order on public.refund_requests(order_id) where status in ('pending','approved');
create index refund_requests_order_idx on public.refund_requests(order_id,created_at);
alter table public.refund_requests enable row level security;
revoke all on public.refund_requests from public, anon, authenticated;
create trigger refund_requests_updated_at before update on public.refund_requests for each row execute function public.set_updated_at();

create table public.refund_items (
  id uuid primary key default gen_random_uuid(),
  refund_request_id uuid not null references public.refund_requests(id),
  payment_request_id uuid not null references public.payment_requests(id),
  amount numeric(18,2) not null check (amount > 0),
  unique (refund_request_id,payment_request_id)
);
alter table public.refund_items enable row level security;
revoke all on public.refund_items from public, anon, authenticated;
