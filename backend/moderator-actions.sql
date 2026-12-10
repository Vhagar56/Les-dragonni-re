-- Already applied. Run after moderator-registry.sql only when rebuilding a fresh database.
create schema if not exists chat_private;
revoke all on schema chat_private from public,anon;
grant usage on schema chat_private to authenticated;
create function chat_private.can_moderate(target uuid) returns boolean language sql stable security definer set search_path='' as $$ select auth.uid() is not null and target<>auth.uid() and public.is_chat_moderator() and not exists(select 1 from public.chat_admins where user_id=target) and not exists(select 1 from public.chat_moderators where user_id=target) and not exists(select 1 from public.chat_verified_names where user_id=target) $$;
revoke all on function chat_private.can_moderate(uuid) from public,anon;
grant execute on function chat_private.can_moderate(uuid) to authenticated;
create policy moderator_delete_message on public.chat_messages for delete to authenticated using (chat_private.can_moderate(author_id));
create policy moderator_read_bans on public.chat_bans for select to authenticated using (chat_private.can_moderate(user_id));
create policy moderator_add_bans on public.chat_bans for insert to authenticated with check (chat_private.can_moderate(user_id));
create policy moderator_remove_bans on public.chat_bans for delete to authenticated using (chat_private.can_moderate(user_id));
create policy moderator_read_log on public.chat_moderation_log for select to authenticated using (public.is_chat_moderator());
