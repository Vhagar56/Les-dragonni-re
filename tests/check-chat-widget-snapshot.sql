\set ON_ERROR_STOP on
create role anon nologin;
create role authenticated nologin;
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable set search_path='' as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
grant usage on schema auth to anon,authenticated;
grant execute on function auth.uid() to anon,authenticated;
\ir /sql/chat-schema.sql
\ir /sql/verified-identities.sql
\ir /sql/moderator-registry.sql
\ir /sql/moderator-actions.sql
\ir /sql/chat-widget-snapshot-diagnostic.sql

insert into auth.users(id) values ('00000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002'),('00000000-0000-0000-0000-000000000003'),('00000000-0000-0000-0000-000000000004'),('00000000-0000-0000-0000-000000000005');
insert into public.chat_members(user_id) values ('00000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002'),('00000000-0000-0000-0000-000000000004');
insert into public.chat_admins(user_id) values ('00000000-0000-0000-0000-000000000005');
insert into public.chat_bans(user_id) values ('00000000-0000-0000-0000-000000000004'),('00000000-0000-0000-0000-000000000005');
insert into public.chat_profiles(user_id,nickname) values ('00000000-0000-0000-0000-000000000001','Test Alice'),('00000000-0000-0000-0000-000000000002','Test Bob');
insert into public.chat_verified_names(user_id,nickname) values ('00000000-0000-0000-0000-000000000001','Vhagar');
insert into public.chat_messages(author_id, body, created_at)
 select case when n%2=0 then '00000000-0000-0000-0000-000000000001'::uuid else '00000000-0000-0000-0000-000000000002'::uuid end,
        'Fictif test '||n, now()-interval '2 hours'+n*interval '1 second'
 from generate_series(1,105) n;
do $$begin
 if has_function_privilege('anon','public.chat_widget_snapshot()','EXECUTE') then raise exception 'anon executable'; end if;
 if not has_function_privilege('authenticated','public.chat_widget_snapshot()','EXECUTE') then raise exception 'authenticated cannot execute'; end if;
 if (select prosecdef from pg_proc where oid='public.chat_widget_snapshot()'::regprocedure) then raise exception 'must be security invoker'; end if;
end$$;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$declare j jsonb:=public.chat_widget_snapshot(); begin
 if j->>'userId'<>'00000000-0000-0000-0000-000000000001' or (j->>'member')::boolean is not true or (j->>'banned')::boolean is not false or jsonb_array_length(j->'messages')<>100 then raise exception 'authorized result invalid %',j; end if;
 if j->'messages'->0->>'id'<>'105' or j->'messages'->99->>'id'<>'6' then raise exception 'limit/order invalid'; end if;
 if j->'messages'->1->>'verifiedNickname'<>'Vhagar' or j->'messages'->0->>'nickname'<>'Test Bob' then raise exception 'label join invalid'; end if;
 if (j->'messages'->0) ? 'email' then raise exception 'private identity exposed'; end if;
end$$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',false);
do $$declare j jsonb:=public.chat_widget_snapshot();begin if (j->>'member')::boolean is not false or jsonb_array_length(j->'messages')<>0 then raise exception 'outsider leak';end if;end$$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',false);
do $$declare j jsonb:=public.chat_widget_snapshot();begin if (j->>'banned')::boolean is not true or jsonb_array_length(j->'messages')<>0 then raise exception 'banned leak';end if;end$$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',false);
do $$declare j jsonb:=public.chat_widget_snapshot();begin if (j->>'banned')::boolean is not true or jsonb_array_length(j->'messages')<>0 then raise exception 'banned admin leak';end if;end$$;
select set_config('request.jwt.claim.sub','',false);
do $$declare j jsonb:=public.chat_widget_snapshot();begin if j->>'userId' is not null or jsonb_array_length(j->'messages')<>0 then raise exception 'missing identity leak';end if;end$$;
reset role;
delete from public.chat_members where user_id='00000000-0000-0000-0000-000000000001';
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$declare j jsonb:=public.chat_widget_snapshot();begin if (j->>'member')::boolean is not false or jsonb_array_length(j->'messages')<>0 then raise exception 'revoked membership leak';end if;end$$;
reset role;
select 'PASS: invoker/anon rights, member limit and labels, outsider, suspension, banned admin, missing identity, revocation' as result;
