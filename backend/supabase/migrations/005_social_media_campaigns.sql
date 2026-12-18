-- PetFinder Migration 005: AI Social Media Promotion & Pet Rescue Automation
-- Target: Supabase PostgreSQL 15+ with pgcrypto
-- Strictly additive & non-destructive. Never drops existing tables, columns, or data.

create extension if not exists pgcrypto;

-- 1. Owner consent controls on lost_reports (privacy-first defaults)
alter table lost_reports add column if not exists allow_social_promotion boolean not null default true;
alter table lost_reports add column if not exists share_contact_in_campaigns boolean not null default false;

-- 2. Connected Social Media Accounts (tokens encrypted/stored server-side only; never exposed to browser)
create table if not exists social_media_accounts (
  id uuid primary key default gen_random_uuid(),
  platform text not null check (platform in ('instagram','facebook','x','telegram','whatsapp','meta_ads')),
  account_name text not null,
  account_id text not null,
  page_id text,
  public_profile_url text,
  access_token_encrypted text,
  token_hint text,
  token_expiry timestamptz,
  connection_status text not null default 'pending_config'
    check (connection_status in ('connected','disconnected','expired','pending_config','error')),
  is_default boolean not null default false,
  preferences jsonb not null default '{}'::jsonb,
  last_checked_at timestamptz,
  last_error text,
  created_by uuid references profiles on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (platform, account_id)
);

-- 3. Global Social Media Settings & Brand/App Promotion Config
create table if not exists social_media_settings (
  id boolean primary key default true check (id),
  app_name text not null default 'PetFinder',
  brand_tagline text not null default 'Every Paw Deserves to Find Its Way Home',
  website_url text not null default '',
  android_app_url text not null default '',
  ios_app_url text not null default '',
  default_cta text not null default 'Help Find This Missing Pet – Report a Sighting on PetFinder',
  auto_generate_draft boolean not null default true,
  require_admin_approval boolean not null default true,
  allow_owner_one_click_instagram boolean not null default true,
  require_paid_ad_approval boolean not null default true,
  research_profiles jsonb not null default '[{"url":"https://www.instagram.com/petnovasprp","label":"Official PetNova Instagram (@petnovasprp)"}]'::jsonb,
  updated_at timestamptz not null default now()
);
insert into social_media_settings (id) values (true) on conflict (id) do nothing;

-- 4. Pet Campaigns
create table if not exists pet_campaigns (
  id uuid primary key default gen_random_uuid(),
  campaign_code text not null unique default 'PN-CAM-' || upper(encode(gen_random_bytes(3), 'hex')),
  lost_pet_report_id uuid not null references lost_reports on delete cascade,
  pet_id uuid references pets on delete set null,
  poster_url text,
  poster_variants jsonb not null default '{}'::jsonb,
  qr_target_url text,
  tracking_slug text not null unique default lower(encode(gen_random_bytes(5), 'hex')),
  instagram_caption text,
  facebook_caption text,
  whatsapp_message text,
  x_caption text,
  telegram_message text,
  promotional_message text,
  location_awareness_message text,
  app_promo_message text,
  hashtags text,
  selected_platforms text[] not null default array['instagram','facebook','whatsapp'],
  ai_provider text not null default 'template',
  ai_intelligence jsonb not null default '{}'::jsonb,
  paid_ad_plan jsonb not null default '{"enabled":false,"status":"not_configured","platform":"meta_ads"}'::jsonb,
  include_owner_contact boolean not null default false,
  campaign_status text not null default 'draft'
    check (campaign_status in ('draft','pending_approval','approved','scheduled','publishing','published','partially_published','failed','paused')),
  approval_status text not null default 'pending'
    check (approval_status in ('pending','approved','rejected')),
  approved_by uuid references profiles on delete set null,
  approved_at timestamptz,
  scheduled_for timestamptz,
  created_by uuid references profiles on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_pet_campaigns_lost on pet_campaigns (lost_pet_report_id, created_at desc);
create index if not exists idx_pet_campaigns_status on pet_campaigns (campaign_status, approval_status, scheduled_for);

-- 5. Individual Platform Posts
create table if not exists campaign_posts (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references pet_campaigns on delete cascade,
  account_id uuid references social_media_accounts on delete set null,
  platform text not null check (platform in ('instagram','facebook','whatsapp','x','telegram','meta_ads')),
  platform_post_id text,
  published_url text,
  caption_used text,
  poster_url_used text,
  publishing_status text not null default 'draft'
    check (publishing_status in ('draft','approved','scheduled','publishing','published','failed','paused','manual_ready')),
  scheduled_for timestamptz,
  published_at timestamptz,
  error_message text,
  retry_count int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (campaign_id, platform)
);
create index if not exists idx_campaign_posts_sched on campaign_posts (publishing_status, scheduled_for);

-- 6. Campaign Analytics
create table if not exists campaign_analytics (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references pet_campaigns on delete cascade,
  platform text not null,
  impressions int not null default 0,
  reach int not null default 0,
  likes int not null default 0,
  comments int not null default 0,
  shares int not null default 0,
  clicks int not null default 0,
  updated_at timestamptz not null default now(),
  unique (campaign_id, platform)
);

-- 7. Campaign Activity History
create table if not exists campaign_history (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references pet_campaigns on delete cascade,
  actor_id uuid references profiles on delete set null,
  action text not null,
  details text,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists idx_campaign_history_cid on campaign_history (campaign_id, created_at desc);

-- 8. Row Level Security & Token Protection
alter table social_media_accounts enable row level security;
alter table social_media_settings enable row level security;
alter table pet_campaigns enable row level security;
alter table campaign_posts enable row level security;
alter table campaign_analytics enable row level security;
alter table campaign_history enable row level security;

drop policy if exists "social_accounts admin" on social_media_accounts;
create policy "social_accounts admin" on social_media_accounts
  for all using (is_admin()) with check (is_admin());

drop policy if exists "social_settings admin write" on social_media_settings;
create policy "social_settings admin write" on social_media_settings
  for all using (is_admin()) with check (is_admin());
drop policy if exists "social_settings public read" on social_media_settings;
create policy "social_settings public read" on social_media_settings
  for select using (true);

drop policy if exists "pet_campaigns admin" on pet_campaigns;
create policy "pet_campaigns admin" on pet_campaigns
  for all using (is_admin()) with check (is_admin());

drop policy if exists "campaign_posts admin" on campaign_posts;
create policy "campaign_posts admin" on campaign_posts
  for all using (is_admin()) with check (is_admin());

drop policy if exists "campaign_analytics admin" on campaign_analytics;
create policy "campaign_analytics admin" on campaign_analytics
  for all using (is_admin()) with check (is_admin());

drop policy if exists "campaign_history admin" on campaign_history;
create policy "campaign_history admin" on campaign_history
  for all using (is_admin()) with check (is_admin());

grant select, insert, update, delete on social_media_accounts, social_media_settings, pet_campaigns, campaign_posts, campaign_analytics, campaign_history to authenticated;
grant select on social_media_settings to anon;

-- CRITICAL SECURITY: Frontend must never read encrypted/raw social media access tokens.
revoke select (access_token_encrypted) on social_media_accounts from anon, authenticated;

-- 9. Public Campaign Click Tracker RPC (used by /c/:slug)
create or replace function public.track_campaign_click(slug text, src_platform text default null)
returns json
language plpgsql security definer set search_path = public as $$
declare
  c pet_campaigns%rowtype;
  plat text := coalesce(nullif(trim(lower(src_platform)), ''), 'direct');
begin
  select * into c from pet_campaigns where tracking_slug = slug limit 1;
  if not found then
    return null;
  end if;

  insert into campaign_analytics (campaign_id, platform, clicks, updated_at)
  values (c.id, plat, 1, now())
  on conflict (campaign_id, platform)
  do update set clicks = campaign_analytics.clicks + 1, updated_at = now();

  return json_build_object(
    'campaign_id', c.id,
    'campaign_code', c.campaign_code,
    'lost_report_id', c.lost_pet_report_id,
    'poster_url', c.poster_url
  );
end $$;

grant execute on function public.track_campaign_click(text, text) to anon, authenticated;

-- 10. Admin helper to fetch lost-report contact info ONLY when owner consented
create or replace function public.admin_get_campaign_report_context(lid uuid)
returns json
language plpgsql stable security definer set search_path = public as $$
declare
  lr lost_reports%rowtype;
  rp report_private%rowtype;
  p pets%rowtype;
begin
  if not is_admin() then
    raise exception 'Admin privileges required';
  end if;
  select * into lr from lost_reports where id = lid;
  if not found then return null; end if;

  if lr.pet_id is not null then
    select * into p from pets where id = lr.pet_id;
  end if;
  if lr.share_contact_in_campaigns then
    select * into rp from report_private where kind = 'lost' and report_id = lr.id;
  end if;

  return json_build_object(
    'report', row_to_json(lr),
    'pet', case when p.id is not null then json_build_object('id', p.id, 'license_no', p.license_no, 'name', p.name) else null end,
    'owner_contact_allowed', lr.share_contact_in_campaigns,
    'contact', case when lr.share_contact_in_campaigns and rp.report_id is not null
      then json_build_object('name', rp.contact_name, 'phone', rp.contact_phone)
      else null end
  );
end $$;

grant execute on function public.admin_get_campaign_report_context(uuid) to authenticated;
