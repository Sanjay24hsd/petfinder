-- PetNova migration 004: Backfill missing profile rows & add self-healing ensure_profile() RPC
-- Fixes FK errors such as "found_reports_owner_id_fkey" when an auth.users account exists
-- without a matching public.profiles row (e.g. created before schema/triggers were applied).

insert into public.profiles (id, full_name, phone, city, location, account_roles)
select
  u.id,
  u.raw_user_meta_data->>'full_name',
  u.raw_user_meta_data->>'phone',
  coalesce(nullif(u.raw_user_meta_data->>'city', ''), nullif(u.raw_user_meta_data->>'location', ''), 'Bengaluru'),
  coalesce(nullif(u.raw_user_meta_data->>'location', ''), nullif(u.raw_user_meta_data->>'city', ''), 'Bengaluru'),
  array['pet_owner','community_user']
from auth.users u
where not exists (select 1 from public.profiles p where p.id = u.id)
on conflict (id) do nothing;

insert into public.privacy_settings (user_id)
select id from public.profiles
on conflict do nothing;

create or replace function public.ensure_profile() returns public.profiles
language plpgsql security definer set search_path = public, auth as $$
declare
  u auth.users%rowtype;
  prof public.profiles%rowtype;
  roles_arr text[];
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  select * into prof from public.profiles where id = auth.uid();
  if found then
    return prof;
  end if;

  select * into u from auth.users where id = auth.uid();
  if not found then
    raise exception 'Auth user record not found';
  end if;

  if u.raw_user_meta_data ? 'account_roles' and jsonb_typeof(u.raw_user_meta_data->'account_roles') = 'array' then
    select array_agg(x) into roles_arr from jsonb_array_elements_text(u.raw_user_meta_data->'account_roles') as x;
  end if;
  if roles_arr is null or array_length(roles_arr, 1) is null then
    roles_arr := array['pet_owner','community_user'];
  end if;

  insert into public.profiles (id, full_name, phone, city, location, account_roles)
  values (
    u.id,
    u.raw_user_meta_data->>'full_name',
    u.raw_user_meta_data->>'phone',
    coalesce(nullif(u.raw_user_meta_data->>'city', ''), nullif(u.raw_user_meta_data->>'location', ''), 'Bengaluru'),
    coalesce(nullif(u.raw_user_meta_data->>'location', ''), nullif(u.raw_user_meta_data->>'city', ''), 'Bengaluru'),
    roles_arr
  )
  on conflict (id) do nothing;

  insert into public.privacy_settings (user_id) values (u.id) on conflict do nothing;

  select * into prof from public.profiles where id = auth.uid();
  return prof;
end $$;

grant execute on function public.ensure_profile() to authenticated;
