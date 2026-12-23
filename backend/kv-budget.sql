-- Isolated migration proposal; not applied to production.
begin;
create table if not exists public.clan_kv_daily_budget (
  day date primary key,
  attempts integer not null check (attempts between 0 and 450)
);
alter table public.clan_kv_daily_budget enable row level security;
revoke all on public.clan_kv_daily_budget from public, anon, authenticated, service_role;
create or replace function public.reserve_clan_kv_write()
returns boolean language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  insert into public.clan_kv_daily_budget as b(day,attempts)
  values ((now() at time zone 'UTC')::date,1)
  on conflict(day) do update set attempts=b.attempts+1
  where b.attempts < 450
  returning attempts into n;
  return n is not null;
end;
$$;
revoke all on function public.reserve_clan_kv_write() from public, anon, authenticated;
grant execute on function public.reserve_clan_kv_write() to service_role;
commit;
