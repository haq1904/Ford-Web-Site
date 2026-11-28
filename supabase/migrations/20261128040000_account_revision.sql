-- Proposed migration: test in isolation after reconciling migration history.
-- A revision must cover changes to both user columns and returned role codes.
alter table public.users add column version bigint not null default 1;

create function public.account_increment_version() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.version = old.version + 1;
  return new;
end;
$$;
revoke all on function public.account_increment_version() from public, anon, authenticated;
create trigger account_version before update on public.users
for each row execute function public.account_increment_version();

create function public.account_role_changed() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    update public.users set updated_at = now() where id = old.user_id;
    return old;
  end if;
  update public.users set updated_at = now() where id = new.user_id;
  if tg_op = 'UPDATE' and old.user_id is distinct from new.user_id then
    update public.users set updated_at = now() where id = old.user_id;
  end if;
  return new;
end;
$$;
revoke all on function public.account_role_changed() from public, anon, authenticated;
create trigger account_role_changed after insert or update or delete on public.user_roles
for each row execute function public.account_role_changed();

create function public.account_role_code_changed() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.code is distinct from new.code then
    update public.users set updated_at = now()
    where id in (select user_id from public.user_roles where role_id = new.id);
  end if;
  return new;
end;
$$;
revoke all on function public.account_role_code_changed() from public, anon, authenticated;
create trigger account_role_code_changed after update of code on public.roles
for each row execute function public.account_role_code_changed();
