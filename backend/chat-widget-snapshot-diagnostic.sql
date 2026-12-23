-- Diagnostic uniquement. Ne pas appliquer en production sans recette et accord de Dan.
-- Read-only RPC: invoker privileges retain all existing RLS policies.
create or replace function public.chat_widget_snapshot()
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare
  caller uuid := auth.uid();
  is_member boolean;
  is_banned boolean;
  message_rows jsonb := '[]'::jsonb;
begin
  if caller is null then
    return jsonb_build_object('userId', null, 'member', false, 'banned', false, 'messages', message_rows);
  end if;
  select public.is_chat_member(), public.is_chat_banned() into is_member, is_banned;
  -- Match the strict widget gate (even a suspended administrator cannot read).
  if is_member is not true or is_banned is distinct from false then
    return jsonb_build_object('userId', caller, 'member', is_member is true, 'banned', is_banned is distinct from false, 'messages', message_rows);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', m.id, 'author_id', m.author_id, 'body', m.body, 'created_at', m.created_at,
    'nickname', p.nickname, 'verifiedNickname', v.nickname
  ) order by m.id desc), '[]'::jsonb)
  into message_rows
  from (select id, author_id, body, created_at from public.chat_messages order by id desc limit 100) m
  left join public.chat_profiles p on p.user_id=m.author_id
  left join public.chat_verified_names v on v.user_id=m.author_id;
  return jsonb_build_object('userId', caller, 'member', true, 'banned', false, 'messages', message_rows);
end;
$$;
revoke all on function public.chat_widget_snapshot() from public, anon, authenticated;
grant execute on function public.chat_widget_snapshot() to authenticated;
