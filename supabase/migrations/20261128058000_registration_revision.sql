-- Proposed only: test in an isolated database and reconcile migration history.
alter table public.registration_cases add column version bigint not null default 1;
alter table public.registration_checklist_items add column version bigint not null default 1;
create function public.registration_increment_version() returns trigger language plpgsql set search_path = '' as $$
begin new.version = old.version + 1; return new; end; $$;
revoke all on function public.registration_increment_version() from public, anon, authenticated;
create trigger registration_case_version before update on public.registration_cases for each row execute function public.registration_increment_version();
create trigger registration_item_version before update on public.registration_checklist_items for each row execute function public.registration_increment_version();
create index registration_cases_assigned_to_idx on public.registration_cases (assigned_to);
create index registration_items_case_id_idx on public.registration_checklist_items (case_id);
