-- PROPOSAL: isolated tests only. Never apply until authorized and reviewed.
-- Provisioning leaves no token and the new route denied until an explicit digest insert.
begin;
-- Supabase postgres issue #2348: GRANT ... TO CURRENT_USER can crash the
-- backend. Require the exact trusted deployment role and use an explicit name.
do $preflight$
begin
  if current_user <> 'postgres' then
    raise exception 'guard migration requires postgres deployment role' using errcode='42501';
  end if;
end;
$preflight$;
create role clan_budget_guard_owner nologin noinherit nocreatedb nocreaterole noreplication nobypassrls;
grant clan_budget_guard_owner to postgres;
create schema clan_budget_private;
revoke all on schema clan_budget_private from public, anon, authenticated, service_role;
grant usage on schema clan_budget_private to anon, clan_budget_guard_owner;
create table clan_budget_private.worker_token (
  id boolean primary key default true check(id),
  digest bytea not null check(octet_length(digest)=32),
  enabled boolean not null default false
);
alter table clan_budget_private.worker_token enable row level security;
revoke all on clan_budget_private.worker_token from public, anon, authenticated, service_role;
grant select on clan_budget_private.worker_token to clan_budget_guard_owner;
create policy guard_digest_read on clan_budget_private.worker_token for select to clan_budget_guard_owner using (true);
grant usage on schema public to clan_budget_guard_owner;
grant execute on function public.reserve_clan_kv_write() to clan_budget_guard_owner;
create function clan_budget_private.reserve_guarded()
returns boolean language plpgsql security definer volatile set search_path = '' as $$
declare supplied text; expected bytea; observed bytea; difference integer := 0;
begin
  if current_setting('request.method',true) is distinct from 'POST' then
    raise exception 'permission denied' using errcode='42501';
  end if;
  supplied := current_setting('request.headers',true)::jsonb->>'x-clan-budget-token';
  if supplied is null or octet_length(supplied)<>64 or supplied !~ '^[0-9a-f]{64}$' then
    raise exception 'permission denied' using errcode='42501';
  end if;
  select digest into expected from clan_budget_private.worker_token where id and enabled;
  if expected is null then
    raise exception 'permission denied' using errcode='42501';
  end if;
  observed := pg_catalog.sha256(pg_catalog.convert_to(supplied,'UTF8'));
  -- Fixed 32-byte comparison, no early return based on matching bytes.
  for i in 0..31 loop
    difference := difference | (pg_catalog.get_byte(expected,i) # pg_catalog.get_byte(observed,i));
  end loop;
  if difference <> 0 then
    raise exception 'permission denied' using errcode='42501';
  end if;
  return public.reserve_clan_kv_write();
end;
$$;
revoke all on function clan_budget_private.reserve_guarded() from public, anon, authenticated, service_role;
grant execute on function clan_budget_private.reserve_guarded() to anon;
grant create on schema clan_budget_private to clan_budget_guard_owner;
alter function clan_budget_private.reserve_guarded() owner to clan_budget_guard_owner;
revoke create on schema clan_budget_private from clan_budget_guard_owner;
create function public.reserve_clan_kv_write_guarded()
returns boolean language sql security invoker volatile set search_path='' as $$
  select clan_budget_private.reserve_guarded();
$$;
revoke all on function public.reserve_clan_kv_write_guarded() from public, anon, authenticated, service_role;
grant execute on function public.reserve_clan_kv_write_guarded() to anon;
commit;
