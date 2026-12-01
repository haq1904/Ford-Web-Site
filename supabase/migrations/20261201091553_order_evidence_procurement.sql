-- Storage only; do not enable import confirmation or business transitions
-- until preview, approval, file access, and transaction policies are implemented.
create table public.vehicle_imports (
 id uuid primary key default gen_random_uuid(),
 uploaded_by uuid not null references public.users(id),
 source_file_id uuid references public.stored_files(id),
 status text not null default 'preview' check (status in ('preview','confirmed','cancelled','expired')),
 confirmed_by uuid references public.users(id),
 confirmed_at timestamptz,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 check ((status='confirmed' and confirmed_by is not null and confirmed_at is not null) or (status<>'confirmed' and confirmed_by is null and confirmed_at is null))
);
alter table public.vehicle_imports enable row level security;
revoke all on public.vehicle_imports from public, anon, authenticated;
create trigger vehicle_imports_updated_at before update on public.vehicle_imports for each row execute function public.set_updated_at();

create table public.vehicle_import_rows (
 id uuid primary key default gen_random_uuid(),
 import_id uuid not null references public.vehicle_imports(id),
 row_number integer not null check (row_number > 0),
 parsed_data jsonb not null default '{}'::jsonb,
 validation_errors jsonb not null default '[]'::jsonb,
 vehicle_id uuid references public.vehicles(id),
 unique (import_id,row_number),
 check (jsonb_typeof(parsed_data)='object'),
 check (jsonb_typeof(validation_errors)='array')
);
alter table public.vehicle_import_rows enable row level security;
revoke all on public.vehicle_import_rows from public, anon, authenticated;

alter table public.ford_order_requests add column approval_request_id uuid references public.approval_requests(id);
alter table public.handovers add column inspection_confirmed_by uuid references public.users(id);
alter table public.handovers add column inspection_confirmed_at timestamptz;
alter table public.handovers add column inspection_photo_file_id uuid references public.stored_files(id);
