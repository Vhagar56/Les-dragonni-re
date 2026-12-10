-- Supabase / PostgreSQL. À appliquer sur un projet appartenant au propriétaire du site.
create table public.chat_admins (user_id uuid primary key references auth.users(id) on delete cascade);
create table public.chat_bans (user_id uuid primary key references auth.users(id) on delete cascade, created_at timestamptz not null default now());
create table public.chat_messages (
 id bigint generated always as identity primary key,
 author_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 body text not null check (char_length(btrim(body)) between 1 and 500),
 created_at timestamptz not null default now()
);
alter table public.chat_admins enable row level security;
alter table public.chat_bans enable row level security;
alter table public.chat_messages enable row level security;
create function public.is_chat_admin() returns boolean language sql stable security definer set search_path = '' as $$ select exists(select 1 from public.chat_admins where user_id = auth.uid()) $$;
create function public.is_chat_banned() returns boolean language sql stable security definer set search_path = '' as $$ select exists(select 1 from public.chat_bans where user_id = auth.uid()) $$;
revoke all on function public.is_chat_admin() from public;
revoke all on function public.is_chat_banned() from public;
grant execute on function public.is_chat_admin() to authenticated;
grant execute on function public.is_chat_banned() to authenticated;
revoke all on public.chat_admins, public.chat_bans, public.chat_messages from anon, authenticated;
grant select, delete on public.chat_messages to authenticated;
grant insert(body) on public.chat_messages to authenticated;
grant select, insert, delete on public.chat_bans to authenticated;
create policy chat_read on public.chat_messages for select to authenticated using (not public.is_chat_banned() or public.is_chat_admin());
create policy chat_send on public.chat_messages for insert to authenticated with check (author_id = auth.uid() and not public.is_chat_banned());
create policy chat_delete on public.chat_messages for delete to authenticated using (public.is_chat_admin());
create policy bans_read on public.chat_bans for select to authenticated using (public.is_chat_admin());
create policy bans_add on public.chat_bans for insert to authenticated with check (public.is_chat_admin() and user_id <> auth.uid());
create policy bans_remove on public.chat_bans for delete to authenticated using (public.is_chat_admin());
-- Vhagar est le propriétaire du site. Son compte vérifié est désigné administrateur depuis la console SQL.
-- Dragooneleven est le chef du clan dans le jeu, sans privilège administratif automatique sur le site.
-- Ne jamais exposer une clé service_role dans le navigateur.

-- Pseudos publics indépendants des adresses e-mail.
create table public.chat_profiles (
 user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
 nickname text not null check (char_length(btrim(nickname)) between 2 and 24)
);
create unique index chat_nickname_unique on public.chat_profiles (lower(btrim(nickname)));
alter table public.chat_profiles enable row level security;
revoke all on public.chat_profiles from anon, authenticated;
grant select on public.chat_profiles to authenticated;
grant insert(nickname), update(nickname) on public.chat_profiles to authenticated;
create policy profile_read on public.chat_profiles for select to authenticated using (true);
create policy profile_create on public.chat_profiles for insert to authenticated with check (user_id=auth.uid() and not public.is_chat_banned());
create policy profile_edit on public.chat_profiles for update to authenticated using (user_id=auth.uid() and not public.is_chat_banned()) with check (user_id=auth.uid());
-- Limitation des envois par compte, sérialisée pour empêcher les courses.
create function public.chat_rate_limit() returns trigger language plpgsql security definer set search_path = '' as $$
begin
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.author_id::text,0));
 if (select count(*) from public.chat_messages where author_id=new.author_id and created_at > now()-interval '10 seconds') >= 3 then
   raise exception 'Limite de messages atteinte';
 end if;
 return new;
end $$;
create index chat_messages_author_time on public.chat_messages(author_id,created_at);
create trigger chat_rate before insert on public.chat_messages for each row execute function public.chat_rate_limit();

-- Accès sur invitation : le propriétaire approuve les comptes.
create table public.chat_members (user_id uuid primary key references auth.users(id) on delete cascade);
alter table public.chat_members enable row level security;
revoke all on public.chat_members from anon, authenticated;
grant select,insert,delete on public.chat_members to authenticated;
create policy members_admin on public.chat_members for all to authenticated using (public.is_chat_admin()) with check (public.is_chat_admin());
create function public.is_chat_member() returns boolean language sql stable security definer set search_path='' as $$ select public.is_chat_admin() or exists(select 1 from public.chat_members where user_id=auth.uid()) $$;
revoke all on function public.is_chat_member() from public;
grant execute on function public.is_chat_member() to authenticated;
alter policy chat_read on public.chat_messages using (public.is_chat_member() and (not public.is_chat_banned() or public.is_chat_admin()));
alter policy chat_send on public.chat_messages with check (author_id=auth.uid() and public.is_chat_member() and not public.is_chat_banned());
alter policy profile_read on public.chat_profiles using (public.is_chat_member() or user_id=auth.uid());
alter policy profile_create on public.chat_profiles with check (user_id=auth.uid() and not public.is_chat_banned() and (lower(regexp_replace(nickname,'[^a-zA-Z0-9]','','g')) not in ('vhagar','dragooneleven','admin','administrateur','chef','moderateur') or public.is_chat_admin()));
alter policy profile_edit on public.chat_profiles with check (user_id=auth.uid() and (lower(regexp_replace(nickname,'[^a-zA-Z0-9]','','g')) not in ('vhagar','dragooneleven','admin','administrateur','chef','moderateur') or public.is_chat_admin()));
create table public.chat_moderation_log (id bigint generated always as identity primary key, actor uuid, action text not null, target text not null, created_at timestamptz not null default now());
alter table public.chat_moderation_log enable row level security;
revoke all on public.chat_moderation_log from anon,authenticated;
grant select on public.chat_moderation_log to authenticated;
create policy log_read on public.chat_moderation_log for select to authenticated using (public.is_chat_admin());
create function public.log_chat_action() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_table_name='chat_messages' then
 insert into public.chat_moderation_log(actor,action,target) values(auth.uid(),'message_delete',old.id::text);
 elsif tg_op='INSERT' then
 insert into public.chat_moderation_log(actor,action,target) values(auth.uid(),tg_table_name||'_add',new.user_id::text);
 else
 insert into public.chat_moderation_log(actor,action,target) values(auth.uid(),tg_table_name||'_remove',old.user_id::text);
 end if;
 return null;
end $$;
create trigger audit_delete after delete on public.chat_messages for each row execute function public.log_chat_action();
create trigger audit_bans after insert or delete on public.chat_bans for each row execute function public.log_chat_action();
create trigger audit_members after insert or delete on public.chat_members for each row execute function public.log_chat_action();
