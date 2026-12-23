-- Isolated candidate: atomic registration/correction and conditional reconciliation.
-- Only verified service-side Edge invocation can execute; no new authenticated/anon grant.
create or replace function public.clan_membership_apply_guarded(
 p_user uuid, p_action text, p_tag text, p_nickname text, p_official_name text,
 p_in_clan boolean, p_metadata_tag text, p_expected_tag text, p_expected_status text,
 p_expected_updated timestamptz, p_expected_left timestamptz
) returns text language plpgsql security invoker set search_path = '' as $$
declare
 existing public.chat_access_requests%rowtype;
 has_existing boolean;
 now_at timestamptz := clock_timestamp();
 label text;
begin
 if p_user is null or p_action is null or p_action not in ('register','correct_tag','reconcile') then return 'invalid_action'; end if;
 -- Short transaction only, no network while locked. Prevent check/write races including admin
 -- and reconciliation. All paths take tables in the same order. No change to RLS/grants on tables.
 lock table public.chat_access_requests, public.chat_admins, public.chat_bans,
   public.chat_members, public.chat_moderators, public.chat_verified_names in share row exclusive mode;
 select * into existing from public.chat_access_requests where user_id=p_user;
 has_existing := found;
 if exists(select 1 from public.chat_bans where user_id=p_user) then return 'banned'; end if;
 if has_existing and (existing.manual_override or existing.status='refused') then return 'manual_review'; end if;
 if has_existing is distinct from (p_expected_tag is not null) or
    (has_existing and (existing.player_tag is distinct from p_expected_tag or existing.status is distinct from p_expected_status or
      existing.updated_at is distinct from p_expected_updated or existing.left_at is distinct from p_expected_left)) then
   return 'request_changed';
 end if;
 if p_action='reconcile' then
   if not has_existing or existing.status not in ('pending','accepted') or p_tag is distinct from existing.player_tag then return 'request_changed'; end if;
   if p_in_clan then
     if exists(select 1 from public.chat_access_requests where player_tag=p_tag and status='refused') then return 'tag_refused'; end if;
     update public.chat_access_requests set status='accepted',nickname=case when p_official_name is not null and char_length(btrim(p_official_name)) between 2 and 24 then btrim(p_official_name) else existing.nickname end,left_at=null,verified_at=now_at,updated_at=now_at where user_id=p_user;
     insert into public.chat_members(user_id) values(p_user) on conflict(user_id) do nothing;
     if p_official_name is not null and char_length(btrim(p_official_name)) between 2 and 24 then
       insert into public.chat_profiles(user_id,nickname) values(p_user,btrim(p_official_name)) on conflict do nothing;
     end if;
     return case when existing.status='pending' then 'activated' when existing.left_at is not null then 'restored' else 'unchanged' end;
   end if;
   if existing.status='pending' then return 'unchanged'; end if;
   if existing.left_at is null then
     update public.chat_access_requests set left_at=now_at,updated_at=now_at where user_id=p_user;
     return 'grace_started';
   end if;
   if existing.left_at <= now_at - interval '7 days' then
     delete from public.chat_members where user_id=p_user;
     return 'suspended';
   end if;
   return 'unchanged';
 end if;
 -- Existing authorized/official accounts never replace their identity through registration/correction.
 if exists(select 1 from public.chat_members where user_id=p_user) or
    exists(select 1 from public.chat_admins where user_id=p_user) or
    exists(select 1 from public.chat_moderators where user_id=p_user) or
    exists(select 1 from public.chat_verified_names where user_id=p_user) or
    (has_existing and (existing.status='accepted' or existing.verified_at is not null)) then
    return 'identity_locked';
 end if;
 if p_action='correct_tag' then
   if (has_existing and existing.status<>'pending') or (not has_existing and p_metadata_tag is not null)
   then return 'correction_not_allowed'; end if;
 end if;
 if p_action='register' and has_existing and p_tag is distinct from existing.player_tag then return 'request_changed'; end if;
 if p_nickname is null or char_length(btrim(p_nickname)) not between 2 and 24 then return 'invalid_nickname'; end if;
 if p_tag is null or p_tag !~ '^#[0289PYLQGRJCUV]{3,15}$' then return 'invalid_tag'; end if;
 if exists(select 1 from public.chat_access_requests where player_tag=p_tag and status='refused') then return 'tag_refused'; end if;
 if exists(select 1 from public.chat_access_requests where player_tag=p_tag and status<>'refused' and user_id<>p_user) then return 'tag_already_used'; end if;
 label := case when p_in_clan and p_official_name is not null and char_length(btrim(p_official_name)) between 2 and 24 then btrim(p_official_name) else btrim(p_nickname) end;
 insert into public.chat_access_requests(user_id,nickname,player_tag,status,manual_override,left_at,verified_at,updated_at)
 values(p_user,label,p_tag,case when p_in_clan then 'accepted' else 'pending' end,false,null,case when p_in_clan then now_at else null end,now_at)
 on conflict(user_id) do update set nickname=excluded.nickname,player_tag=excluded.player_tag,status=excluded.status,
 manual_override=false,left_at=null,verified_at=excluded.verified_at,updated_at=excluded.updated_at;
 if p_in_clan then
   insert into public.chat_members(user_id) values(p_user) on conflict(user_id) do nothing;
   if p_official_name is not null and char_length(btrim(p_official_name)) between 2 and 24 then
     insert into public.chat_profiles(user_id,nickname) values(p_user,btrim(p_official_name)) on conflict do nothing;
   end if;
   return 'accepted';
 end if;
 return 'pending';
end
$$;
revoke all on function public.clan_membership_apply_guarded(uuid,text,text,text,text,boolean,text,text,text,timestamptz,timestamptz) from public, anon, authenticated;
grant execute on function public.clan_membership_apply_guarded(uuid,text,text,text,text,boolean,text,text,text,timestamptz,timestamptz) to service_role;
