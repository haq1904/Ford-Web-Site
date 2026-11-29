-- Profile avatars remain private server-managed objects.  Apply only through
-- the normal migration workflow; this migration does not create a Storage bucket.
alter table public.users
  add column if not exists avatar_file_id uuid null references public.stored_files(id);

create index if not exists users_avatar_file_id_idx
  on public.users (avatar_file_id)
  where avatar_file_id is not null;

-- A failed object deletion must not reopen broad file access.  Keep a small,
-- server-only retry queue for detached avatar metadata instead.
create table if not exists public.profile_avatar_cleanup (
  file_id uuid primary key references public.stored_files(id) on delete cascade,
  created_at timestamptz not null default now(),
  attempts integer not null default 0 check (attempts >= 0),
  last_attempt_at timestamptz null
);

alter table public.profile_avatar_cleanup enable row level security;
revoke all on table public.profile_avatar_cleanup from public, anon, authenticated;
