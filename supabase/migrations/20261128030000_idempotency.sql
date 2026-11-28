-- Apply only after migration history has been reconciled and verified locally.
create table public.api_idempotency (
  actor_id uuid not null references public.users(id),
  idempotency_key uuid not null,
  request_hash text not null check (length(request_hash) = 64),
  response_status integer check (response_status between 200 and 299),
  response_body jsonb,
  response_headers jsonb,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  primary key (actor_id, idempotency_key),
  check ((completed_at is null and response_status is null and response_headers is null)
    or (completed_at is not null and response_status is not null and response_headers is not null))
);
alter table public.api_idempotency enable row level security;
revoke all on table public.api_idempotency from public, anon, authenticated;
