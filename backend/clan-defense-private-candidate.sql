-- Private recipe only. Apply separately after explicit owner approval.
-- The two public snapshot columns retain their existing shape and ACLs.
begin;
create schema if not exists clan_defense_private;
revoke all on schema clan_defense_private from public, anon, authenticated;
grant usage on schema clan_defense_private to service_role;
create table if not exists clan_defense_private.archives (
  war_key text primary key check (war_key ~ '^(cwl:#[A-Z0-9]+|[0-9]{8}T[0-9]{6}(\.[0-9]+)?Z)$'),
  revision bigint not null check (revision >= 1),
  archive jsonb not null check (jsonb_typeof(archive) = 'object'),
  updated_at timestamptz not null default now()
);
alter table clan_defense_private.archives enable row level security;
revoke all on table clan_defense_private.archives from public, anon, authenticated, service_role;
grant select, insert, update on table clan_defense_private.archives to service_role;
-- Supabase service_role bypasses RLS; there are no policies permitting user roles.
-- Security invoker functions do not grant any additional access to callers.

create or replace function public.clan_defense_collector_read(p_include_full boolean)
returns jsonb
language plpgsql stable security invoker
set search_path = pg_catalog
as $$
declare
  f jsonb;
  w jsonb;
  evidence jsonb;
begin
  select s."full", s.war into strict f,w
    from public.clan_public_live s where s.id='clan';
  if jsonb_path_exists(f,'$.**.defenseArchive') or jsonb_path_exists(w,'$.**.defenseArchive') then
    raise exception 'Unexpected raw defense in public data';
  end if;
  -- Only current/recent delta and retained CWL groups require hydration.
  -- Historical rows stay in the private table; they are never deleted.
  with keys(k) as (
    select jsonb_object_keys(coalesce(w->'delta','{}'::jsonb))
    union select f#>>'{members,currentWar,startTime}'
    union select w#>>'{currentWar,startTime}'
    union select 'cwl:' || jsonb_object_keys(coalesce(f#>'{members,cwlGroup,matches}','{}'::jsonb))
    union select 'cwl:' || jsonb_object_keys(coalesce(w#>'{cwlGroup,matches}','{}'::jsonb))
    union select 'cwl:' || jsonb_object_keys(coalesce(d.value->'matches','{}'::jsonb))
      from jsonb_each(coalesce(w->'cwlClosedDetails','{}'::jsonb)) d
  )
  select coalesce(jsonb_object_agg(a.war_key,jsonb_build_object('revision',a.revision,'archive',a.archive)),'{}'::jsonb)
    into evidence from clan_defense_private.archives a join keys on a.war_key=keys.k;
  return jsonb_build_object(
    'row',case when p_include_full then jsonb_build_object('full',f,'war',w) else jsonb_build_object('war',w) end,
    'expected',jsonb_build_object('fullAt',f#>>'{members,updatedAt}','warAt',w->>'checkedAt'),
    'archives',evidence);
end;
$$;
revoke all on function public.clan_defense_collector_read(boolean) from public, anon, authenticated;
grant execute on function public.clan_defense_collector_read(boolean) to service_role;

create or replace function public.clan_defense_collector_publish(p_expected jsonb,p_row jsonb,p_archives jsonb)
returns jsonb
language plpgsql security invoker
set search_path = pg_catalog
as $$
declare
  old_f jsonb;
  old_w jsonb;
  new_f jsonb;
  new_w jsonb;
  key text;
  proposal jsonb;
  archive jsonb;
  old_rev bigint;
  prior_archive jsonb;
  village record;
  facts record;
  new_fact jsonb;
  field text;
  wanted bigint;
  changed integer:=0;
begin
  -- Same existing public row, single transaction for public + private writes.
  -- Serialize concurrent collectors and reject any stale read (both clocks).
  select s."full",s.war into strict old_f,old_w
    from public.clan_public_live s where s.id='clan' for update;
  if p_expected is distinct from jsonb_build_object('fullAt',old_f#>>'{members,updatedAt}','warAt',old_w->>'checkedAt') then
    raise exception 'Stale collector snapshot';
  end if;
  if jsonb_typeof(p_row) is distinct from 'object' or jsonb_typeof(p_archives) is distinct from 'object'
    or not (p_row ? 'war') or (p_row - 'full' - 'war') <> '{}'::jsonb
    or jsonb_typeof(p_row->'war') is distinct from 'object'
    or (p_row ? 'full' and jsonb_typeof(p_row->'full') is distinct from 'object')
    or jsonb_path_exists(p_row,'$.**.defenseArchive') then
    raise exception 'Invalid public snapshot';
  end if;
  new_f := coalesce(p_row->'full',old_f);
  new_w := p_row->'war';
  if jsonb_path_exists(new_f,'$.**.defenseArchive') or jsonb_path_exists(new_w,'$.**.defenseArchive') then
    raise exception 'Unexpected raw defense in public data';
  end if;
  if (new_w->>'checkedAt') is null
    or (new_w->>'checkedAt')::timestamptz <= (old_w->>'checkedAt')::timestamptz
    or (new_f#>>'{members,updatedAt}') is null
    or ((p_row ? 'full') and (new_f#>>'{members,updatedAt}')::timestamptz <= (old_f#>>'{members,updatedAt}')::timestamptz)
    or (new_w->>'fullUpdatedAt')::timestamptz is distinct from (new_f#>>'{members,updatedAt}')::timestamptz
    or new_f#>>'{members,clan,tag}' is distinct from old_f#>>'{members,clan,tag}' then
    raise exception 'Invalid or regressing snapshot clock';
  end if;
  for key,proposal in select e.key,e.value from jsonb_each(p_archives) e loop
    archive := proposal->'archive';
    if jsonb_typeof(proposal) is distinct from 'object'
      or not (proposal ? 'expectedRevision')
      or jsonb_typeof(archive) is distinct from 'object'
      or archive->>'ownTag' is distinct from old_f#>>'{members,clan,tag}'
      or archive->>'source' is distinct from 'officialWarResponse'
      or archive->>'version' is distinct from '1'
      or jsonb_typeof(archive->'roster') is distinct from 'object'
      or jsonb_typeof(archive->'attacks') is distinct from 'object'
      or jsonb_typeof(archive->'coverage') is distinct from 'object'
      or jsonb_typeof(archive->'teamSize') is distinct from 'number'
      or jsonb_typeof(archive->'attacksPerMember') is distinct from 'number'
      or (key not like 'cwl:%' and key is distinct from archive->>'startTime') then
      raise exception 'Invalid private archive';
    end if;
    wanted := (proposal->>'expectedRevision')::bigint;
    select a.revision,a.archive into old_rev,prior_archive from clan_defense_private.archives a where a.war_key=key for update;
    if found then
      if wanted is distinct from old_rev then raise exception 'Stale private archive'; end if;
      -- Second, storage-layer guard for preserved facts, even if a future
      -- collector has a programming error. Never remove historical evidence.
      foreach field in array array['version','source','ownTag','opponentTag','startTime','teamSize','attacksPerMember'] loop
        if prior_archive->field is distinct from archive->field then raise exception 'Private identity changed'; end if;
      end loop;
      if not ((archive->'roster') @> (prior_archive->'roster'))
         or not ((archive->'attacks') @> (prior_archive->'attacks'))
         or not (coalesce(archive->'bestReferences','{}'::jsonb) @> coalesce(prior_archive->'bestReferences','{}'::jsonb))
         or (prior_archive ? 'finalEvidence' and archive->'finalEvidence' is distinct from prior_archive->'finalEvidence')
         or (prior_archive->>'conflict'='true' and archive->>'conflict' is distinct from 'true')
         or (prior_archive->>'opponentRosterObserved'='true' and archive->>'opponentRosterObserved' is distinct from 'true') then
        raise exception 'Private facts lost';
      end if;
      for village in select e.key,e.value from jsonb_each(coalesce(prior_archive->'villageEvidence','{}'::jsonb)) e loop
        for facts in select e.key,e.value from jsonb_each(village.value) e loop
          new_fact := archive->'villageEvidence'->village.key->facts.key;
          if new_fact is null or (facts.key like 'final%' and new_fact is distinct from facts.value)
             or (facts.key not like 'final%' and (jsonb_typeof(new_fact) is distinct from jsonb_typeof(facts.value) or new_fact < facts.value)) then
            raise exception 'Private village evidence lost';
          end if;
        end loop;
      end loop;
      update clan_defense_private.archives a set archive=proposal->'archive', revision=old_rev+1, updated_at=now() where a.war_key=key;
    else
      if wanted is not null then raise exception 'Missing private archive'; end if;
      insert into clan_defense_private.archives(war_key,revision,archive) values(key,1,proposal->'archive');
    end if;
    changed:=changed+1;
  end loop;
  if p_row ? 'full' then
    update public.clan_public_live set "full"=new_f,war=new_w where id='clan';
  else
    update public.clan_public_live set war=new_w where id='clan';
  end if;
  return jsonb_build_object('updated',changed,'committed',true);
end;
$$;
revoke all on function public.clan_defense_collector_publish(jsonb,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.clan_defense_collector_publish(jsonb,jsonb,jsonb) to service_role;
commit;
