-- Les demandes sont créées et vérifiées côté serveur par l'Edge Function.
-- Les utilisateurs ne peuvent ni s'accorder des droits ni modifier leur propre décision.
alter table public.chat_access_requests
  add column if not exists manual_override boolean not null default false,
  add column if not exists left_at timestamptz,
  add column if not exists verified_at timestamptz,
  add column if not exists updated_at timestamptz not null default now();

-- Un tag ne peut être associé qu'à une seule demande active.
create unique index if not exists chat_access_requests_tag_active_unique
  on public.chat_access_requests (upper(replace(player_tag, '#', '')))
  where status <> 'refused';

create index if not exists chat_access_requests_status_left_at_idx
  on public.chat_access_requests (status, left_at);

-- La décision reste réservée aux administrateurs via la politique request_decide déjà en place.
grant update on public.chat_access_requests to authenticated;

create or replace function public.touch_chat_access_request_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists chat_access_requests_touch_updated_at on public.chat_access_requests;
create trigger chat_access_requests_touch_updated_at
before update on public.chat_access_requests
for each row execute function public.touch_chat_access_request_updated_at();
