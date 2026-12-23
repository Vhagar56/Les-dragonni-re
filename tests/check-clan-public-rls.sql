\set ON_ERROR_STOP on
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
\i /tmp/clan-public-live.sql
set role service_role;
insert into public.clan_public_live values ('clan','{"members":{"updatedAt":"test"}}','{"warStatus":"available"}');
update public.clan_public_live set war='{"warStatus":"unavailable"}' where id='clan';
reset role;
set role anon;
do $$
begin
  if (select count(*) from public.clan_public_live) <> 1 then raise exception 'anonymous select failed'; end if;
  if has_table_privilege('public.clan_public_live','INSERT,UPDATE,DELETE,TRUNCATE') then raise exception 'anonymous write privilege'; end if;
  begin
    update public.clan_public_live set war='{}' where id='clan';
    raise exception 'anonymous UPDATE was permitted';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
set role authenticated;
do $$
begin
  if (select count(*) from public.clan_public_live) <> 1 then raise exception 'authenticated select failed'; end if;
  if has_table_privilege('public.clan_public_live','INSERT,UPDATE,DELETE,TRUNCATE') then raise exception 'authenticated write privilege'; end if;
end $$;
reset role;
select 'Public read only; service role writes; isolated schema test OK' as result;
