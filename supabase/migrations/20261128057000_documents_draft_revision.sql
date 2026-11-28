-- Proposed only; coordinate revision strategy and migration order before applying.
alter table public.documents add column version bigint not null default 1;
alter table public.document_versions add column version bigint not null default 1;
alter table public.document_versions add column draft_clauses jsonb not null default '[]'::jsonb;
alter table public.document_versions add column draft_note text;
alter table public.document_versions add constraint document_draft_clauses_array check (jsonb_typeof(draft_clauses) = 'array');
create function public.document_increment_version() returns trigger language plpgsql set search_path = '' as $$
begin new.version = old.version + 1; return new; end; $$;
revoke all on function public.document_increment_version() from public, anon, authenticated;
create trigger document_version before update on public.documents for each row execute function public.document_increment_version();
create trigger document_version_revision before update on public.document_versions for each row execute function public.document_increment_version();
