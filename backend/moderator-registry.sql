-- Already applied to the project. For rebuilding a fresh database after chat-schema.sql and verified-identities.sql.
create table public.chat_moderators(user_id uuid primary key references public.chat_members(user_id) on delete cascade);
alter table public.chat_moderators enable row level security;
revoke all on public.chat_moderators from public, anon, authenticated;
grant select,insert,delete on public.chat_moderators to authenticated;
create policy moderators_read on public.chat_moderators for select to authenticated using (user_id=auth.uid() or public.is_chat_admin());
create policy moderators_add on public.chat_moderators for insert to authenticated with check (public.is_chat_admin() and user_id<>auth.uid());
create policy moderators_remove on public.chat_moderators for delete to authenticated using (public.is_chat_admin());
create trigger moderators_audit after insert or delete on public.chat_moderators for each row execute function public.log_chat_action();
create function public.is_chat_moderator() returns boolean language sql stable security invoker set search_path='' as $$ select not public.is_chat_banned() and exists(select 1 from public.chat_moderators where user_id=auth.uid()) $$;
revoke all on function public.is_chat_moderator() from public,anon;
grant execute on function public.is_chat_moderator() to authenticated;
