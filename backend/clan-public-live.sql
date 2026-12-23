-- Only public Clash of Clans data already published in data/*.json.
-- No connection with authentication, members' accounts, chat or private profiles.
begin;
create table if not exists public.clan_public_live (
  id text primary key check (id = 'clan'),
  "full" jsonb not null check (jsonb_typeof("full") = 'object'),
  war jsonb not null check (jsonb_typeof(war) = 'object')
);
alter table public.clan_public_live enable row level security;
revoke all on table public.clan_public_live from public, anon, authenticated;
grant select on table public.clan_public_live to anon, authenticated;
grant select, insert, update on table public.clan_public_live to service_role;
create policy clan_public_live_read on public.clan_public_live
  for select to anon, authenticated using (id = 'clan');
commit;
