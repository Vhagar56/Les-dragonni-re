-- Run only against disposable PostgreSQL after kv-budget.sql.
begin;
do $$
begin
  if has_function_privilege('anon','public.reserve_clan_kv_write()','EXECUTE')
    or has_function_privilege('authenticated','public.reserve_clan_kv_write()','EXECUTE')
    or not has_function_privilege('service_role','public.reserve_clan_kv_write()','EXECUTE')
  then raise exception 'Unexpected reservation permissions'; end if;
  if has_table_privilege('anon','public.clan_kv_daily_budget','SELECT')
    or has_table_privilege('authenticated','public.clan_kv_daily_budget','UPDATE')
  then raise exception 'Unexpected table permissions'; end if;
end $$;
delete from public.clan_kv_daily_budget where day=(now() at time zone 'UTC')::date;
set local role service_role;
do $$
begin
  for i in 1..450 loop
    if not public.reserve_clan_kv_write() then raise exception 'Early refusal at %',i; end if;
  end loop;
  if public.reserve_clan_kv_write() then raise exception 'Budget exceeded'; end if;
end $$;
reset role;
do $$
begin
  if (select attempts from public.clan_kv_daily_budget where day=(now() at time zone 'UTC')::date) is distinct from 450
  then raise exception 'Incorrect persisted count'; end if;
end $$;
rollback;
