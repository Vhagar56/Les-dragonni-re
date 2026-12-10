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
-- Le premier administrateur est désigné uniquement depuis la console SQL du propriétaire.
-- Ne jamais exposer une clé service_role dans le navigateur.
