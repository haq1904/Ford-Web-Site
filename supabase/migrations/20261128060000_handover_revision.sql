-- Proposed only: reconcile revision strategy and migration order before applying.
alter table public.handovers add column version bigint not null default 1;
alter table public.handover_checklist_items add column version bigint not null default 1;
create function public.handover_increment_version() returns trigger language plpgsql set search_path = '' as $$
begin new.version = old.version + 1; return new; end; $$;
revoke all on function public.handover_increment_version() from public, anon, authenticated;
create trigger handover_revision before update on public.handovers for each row execute function public.handover_increment_version();
create trigger handover_checklist_revision before update on public.handover_checklist_items for each row execute function public.handover_increment_version();
