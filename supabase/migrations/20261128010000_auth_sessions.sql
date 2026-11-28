-- Backend-only sessions and shared login throttling. Apply to a development database first.
alter table public.users add column must_change_password boolean not null default true;

create table public.auth_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id),
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  check (expires_at > created_at)
);
create index auth_sessions_user_id_idx on public.auth_sessions (user_id);
alter table public.auth_sessions enable row level security;
revoke all on public.auth_sessions from public, anon, authenticated;

-- Disabling an account must permanently revoke its existing sessions, even if
-- the account is reactivated later.
create function public.revoke_disabled_user_sessions() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.is_active and not new.is_active then
    update public.auth_sessions set revoked_at = now()
    where user_id = new.id and revoked_at is null;
  end if;
  return new;
end;
$$;
revoke all on function public.revoke_disabled_user_sessions() from public, anon, authenticated;
create trigger revoke_disabled_user_sessions after update of is_active on public.users
for each row execute function public.revoke_disabled_user_sessions();

create table public.auth_login_limits (
  key_hash text primary key,
  window_started_at timestamptz not null default now(),
  attempts integer not null default 0 check (attempts >= 0)
);
alter table public.auth_login_limits enable row level security;
revoke all on public.auth_login_limits from public, anon, authenticated;
