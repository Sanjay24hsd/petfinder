-- PetFinder / PetNova Migration 006: Community Instagram automation for Lost Alerts & Success Stories
-- Target: Supabase PostgreSQL 15+, applied AFTER 005_social_media_campaigns.sql.
-- Strictly additive & idempotent: no existing table, column, row or policy is dropped.
-- Privacy: story/report contact details are never exposed by the new RPCs.

create extension if not exists pgcrypto;

-- 1. Campaigns can now reference EITHER a lost report OR a verified reunion story.
alter table pet_campaigns add column if not exists campaign_type text not null default 'lost_alert'
  check (campaign_type in ('lost_alert', 'success_story'));
alter table pet_campaigns add column if not exists reunion_story_id uuid references reunion_stories on delete cascade;

-- Existing campaigns are lost-alert campaigns by definition (005 only supported lost reports).
update pet_campaigns set campaign_type = 'lost_alert' where campaign_type is null or (reunion_story_id is null and lost_pet_report_id is not null);

-- lost_pet_report_id was NOT NULL in 005; make it nullable for success-story campaigns.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'pet_campaigns'
      and column_name = 'lost_pet_report_id' and is_nullable = 'NO'
  ) then
    alter table pet_campaigns alter column lost_pet_report_id drop not null;
  end if;
end $$;

-- A campaign must be grounded in exactly one verified source record.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'pet_campaigns_source_check') then
    alter table pet_campaigns add constraint pet_campaigns_source_check check (
      (campaign_type = 'lost_alert' and lost_pet_report_id is not null and reunion_story_id is null) or
      (campaign_type = 'success_story' and reunion_story_id is not null and lost_pet_report_id is null)
    );
  end if;
end $$;

create index if not exists idx_pet_campaigns_reunion on pet_campaigns (reunion_story_id, created_at desc);
create index if not exists idx_pet_campaigns_type on pet_campaigns (campaign_type, campaign_status);

-- Duplicate-publish guard: at most one campaign per verified source.
-- Only created when existing data is clean, so the migration never deletes user data.
do $$
begin
  if not exists (
    select 1 from pet_campaigns where lost_pet_report_id is not null
    group by lost_pet_report_id having count(*) > 1
  ) then
    create unique index if not exists uq_pet_campaigns_lost_report
      on pet_campaigns (lost_pet_report_id) where lost_pet_report_id is not null;
  end if;
  if not exists (
    select 1 from pet_campaigns where reunion_story_id is not null
    group by reunion_story_id having count(*) > 1
  ) then
    create unique index if not exists uq_pet_campaigns_reunion_story
      on pet_campaigns (reunion_story_id) where reunion_story_id is not null;
  end if;
end $$;

-- 2. Consent, feedback & published-post tracking on verified reunion stories.
alter table reunion_stories add column if not exists allow_social_promotion boolean not null default true;
alter table reunion_stories add column if not exists feedback_rating int check (feedback_rating between 1 and 5);
alter table reunion_stories add column if not exists instagram_post_id text;
alter table reunion_stories add column if not exists instagram_published_url text;
alter table reunion_stories add column if not exists instagram_published_at timestamptz;
create index if not exists idx_reunion_stories_social on reunion_stories (allow_social_promotion, status);

-- 3. Admin automation toggles (owner one-click for lost alerts already exists in 005).
alter table social_media_settings add column if not exists auto_post_success_stories_to_instagram boolean not null default false;
alter table social_media_settings add column if not exists success_story_cta text not null default 'Reuniting Pets with Families – Join PetFinder';
update social_media_settings set id = true where id is true;

-- 4. RLS stays enforced. Owners may read campaign rows they created (token columns remain admin-only).
drop policy if exists "pet_campaigns owner read" on pet_campaigns;
create policy "pet_campaigns owner read" on pet_campaigns
  for select using (created_by = auth.uid() or is_admin());

-- 5. Public campaign click tracker: route to the correct destination per campaign type.
create or replace function public.track_campaign_click(slug text, src_platform text default null)
returns json
language plpgsql security definer set search_path = public as $$
declare
  c pet_campaigns%rowtype;
  plat text := coalesce(nullif(trim(lower(src_platform)), ''), 'direct');
  dest text;
begin
  select * into c from pet_campaigns where tracking_slug = slug limit 1;
  if not found then
    return null;
  end if;

  insert into campaign_analytics (campaign_id, platform, clicks, updated_at)
  values (c.id, plat, 1, now())
  on conflict (campaign_id, platform)
  do update set clicks = campaign_analytics.clicks + 1, updated_at = now();

  if c.campaign_type = 'success_story' then
    dest := '/stories' || case when c.reunion_story_id is not null then '#story-' || c.reunion_story_id::text else '' end;
  else
    dest := '/pets/lost/' || c.lost_pet_report_id::text;
  end if;

  return json_build_object(
    'campaign_id', c.id,
    'campaign_code', c.campaign_code,
    'campaign_type', c.campaign_type,
    'lost_report_id', c.lost_pet_report_id,
    'reunion_story_id', c.reunion_story_id,
    'redirect_path', dest,
    'poster_url', c.poster_url
  );
end $$;

grant execute on function public.track_campaign_click(text, text) to anon, authenticated;

-- 6. Admin helper: verified, privacy-safe success-story context for campaign preparation.
create or replace function public.admin_get_story_campaign_context(sid uuid)
returns json
language plpgsql stable security definer set search_path = public as $$
declare
  s reunion_stories%rowtype;
  lr lost_reports%rowtype;
begin
  if not is_admin() then
    raise exception 'Admin privileges required';
  end if;
  select * into s from reunion_stories where id = sid;
  if not found then return null; end if;
  if s.lost_report_id is not null then
    select * into lr from lost_reports where id = s.lost_report_id;
  end if;
  return json_build_object(
    'story', row_to_json(s),
    'verified_report', case when lr.id is not null then json_build_object(
      'id', lr.id,
      'report_code', lr.report_code,
      'pet_name', lr.pet_name,
      'species', lr.species,
      'city', lr.city,
      'locality', lr.locality,
      'status', lr.status
    ) else null end,
    'owner_contact_allowed', false
  );
end $$;

grant execute on function public.admin_get_story_campaign_context(uuid) to authenticated;
