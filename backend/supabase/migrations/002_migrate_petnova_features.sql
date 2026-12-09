-- PetFinder Migration 002: Non-Destructive Integration of Missing PetNova Features
-- Target: Supabase PostgreSQL 15+ with pgvector & pgcrypto
-- Safety: Strictly additive (ADD COLUMN IF NOT EXISTS, CREATE TABLE IF NOT EXISTS, CREATE OR REPLACE FUNCTION).
-- Never drops tables, columns, or existing records.

-- ============ 1. PROFILE, PRIVACY & AUDIT EXTENSIONS ============
alter table profiles add column if not exists location text;
alter table profiles add column if not exists avatar_url text;
alter table profiles add column if not exists account_roles text[] not null default array['pet_owner','community_user'];
alter table profiles add column if not exists deactivated_at timestamptz;

create or replace function handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
declare
  roles_arr text[];
begin
  if new.raw_user_meta_data ? 'account_roles' and jsonb_typeof(new.raw_user_meta_data->'account_roles') = 'array' then
    select array_agg(x) into roles_arr from jsonb_array_elements_text(new.raw_user_meta_data->'account_roles') as x;
  end if;
  if roles_arr is null or array_length(roles_arr, 1) is null then
    roles_arr := array['pet_owner','community_user'];
  end if;

  insert into profiles (id, full_name, phone, city, location, account_roles)
  values (
    new.id,
    new.raw_user_meta_data->>'full_name',
    new.raw_user_meta_data->>'phone',
    coalesce(nullif(new.raw_user_meta_data->>'city', ''), nullif(new.raw_user_meta_data->>'location', ''), 'Bengaluru'),
    coalesce(nullif(new.raw_user_meta_data->>'location', ''), nullif(new.raw_user_meta_data->>'city', ''), 'Bengaluru'),
    roles_arr
  )
  on conflict (id) do nothing;
  return new;
end $$;

create table if not exists privacy_settings (
  user_id uuid primary key references profiles on delete cascade,
  allow_nearby_alerts boolean not null default true,
  allow_ai_matching boolean not null default true,
  allow_rescue_contact boolean not null default true,
  show_first_name_on_qr boolean not null default true,
  marketing_opt_in boolean not null default false,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
insert into privacy_settings (user_id) select id from profiles on conflict do nothing;

create table if not exists data_deletion_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles on delete cascade,
  status text not null default 'pending' check (status in ('pending','processing','completed','retained_legal')),
  reason text,
  retention_note text,
  requested_at timestamptz not null default now(),
  processed_at timestamptz
);

create table if not exists audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references profiles on delete set null,
  action text not null,
  resource_type text not null,
  resource_id text,
  details jsonb,
  created_at timestamptz not null default now()
);
create index if not exists idx_audit_logs_time on audit_logs (created_at desc);

-- ============ 2. PETS, MULTI-ANGLE PHOTOS & PET PRIVACY ============
alter table pets add column if not exists weight text;
alter table pets add column if not exists medical_info text;
alter table pets add column if not exists vaccination_info text;
alter table pets add column if not exists owner_contact text;
alter table pets add column if not exists registered_location text;
alter table pets add column if not exists status text not null default 'registered';

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'chk_pets_status') then
    alter table pets add constraint chk_pets_status check (status in ('registered','missing','found_reunited'));
  end if;
end $$;

create table if not exists pet_photos (
  id uuid primary key default gen_random_uuid(),
  pet_id uuid not null references pets on delete cascade,
  owner_id uuid not null references profiles on delete cascade,
  angle text not null default 'other' check (angle in ('front_view','left_side','right_side','back_view','full_body','face_closeup','distinctive_markings','other')),
  photo_url text not null,
  embedding vector(512),
  is_public boolean not null default true,
  ai_accessible boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists idx_pet_photos_pet on pet_photos (pet_id, sort_order);

create table if not exists pet_privacy_settings (
  pet_id uuid primary key references pets on delete cascade,
  show_pet_name boolean not null default true,
  show_photos boolean not null default true,
  show_distinctive_marks boolean not null default true,
  show_general_location boolean not null default true,
  allow_ai_matching boolean not null default true,
  show_owner_first_name_on_qr boolean not null default true,
  updated_at timestamptz not null default now()
);
insert into pet_privacy_settings (pet_id) select id from pets on conflict do nothing;

-- ============ 3. QR ROTATION, RICH SCAN LOGS & PUBLIC LOOKUP ============
alter table qr_codes add column if not exists revoked_at timestamptz;
alter table qr_codes add column if not exists replaced_by_id uuid references qr_codes on delete set null;

alter table qr_scans add column if not exists location_text text;
alter table qr_scans add column if not exists finder_phone text;
alter table qr_scans add column if not exists photo_urls text[] not null default '{}';
alter table qr_scans add column if not exists found_report_id uuid;

create or replace function rotate_qr_code(qid uuid) returns table (id uuid, pet_id uuid, code text, active boolean)
language plpgsql security definer set search_path = public as $$
declare
  old_qr qr_codes;
  new_id uuid;
  new_code text;
begin
  select q.* into old_qr from qr_codes q join pets p on p.id = q.pet_id where q.id = qid and p.owner_id = auth.uid();
  if not found then raise exception 'QR code not found or unauthorized'; end if;
  if not is_verified() then raise exception 'Verified account required'; end if;

  new_id := gen_random_uuid();
  new_code := encode(gen_random_bytes(8), 'hex');
  insert into qr_codes (id, pet_id, code, active) values (new_id, old_qr.pet_id, new_code, true);
  update qr_codes set active = false, revoked_at = now(), replaced_by_id = new_id where qr_codes.id = qid;

  return query select new_id, old_qr.pet_id, new_code, true;
end $$;

create or replace function qr_lookup_full(c text) returns json
language plpgsql security definer set search_path = public as $$
declare
  q qr_codes;
  p pets;
  pps pet_privacy_settings;
  ups privacy_settings;
  owner_fn text;
  photos_arr text[];
  active_missing json;
  allow_fn boolean;
begin
  select * into q from qr_codes where code = c and active;
  if not found then return null; end if;
  select * into p from pets where id = q.pet_id;
  select * into pps from pet_privacy_settings where pet_id = p.id;
  select * into ups from privacy_settings where user_id = p.owner_id;

  insert into qr_scans (qr_id) values (q.id);
  perform send_notification(p.owner_id, 'qr_scan', p.name || '''s QR tag was scanned', 'Someone opened the QR identification page.', '/dashboard?tab=scans');

  allow_fn := coalesce(pps.show_owner_first_name_on_qr, true) and coalesce(ups.show_first_name_on_qr, true);
  if allow_fn then
    select coalesce(nullif(split_part(full_name, ' ', 1), ''), 'the owner') into owner_fn from profiles where id = p.owner_id;
  else
    owner_fn := 'the owner';
  end if;

  if coalesce(pps.show_photos, true) then
    select array_agg(pp.photo_url order by pp.sort_order asc, pp.created_at asc) into photos_arr
    from pet_photos pp where pp.pet_id = p.id and pp.is_public;
    if photos_arr is null or array_length(photos_arr, 1) is null then
      if p.photo_url is not null then photos_arr := array[p.photo_url]; else photos_arr := '{}'; end if;
    end if;
  else
    photos_arr := '{}';
  end if;

  select json_build_object(
    'id', l.id,
    'report_code', l.report_code,
    'last_seen_location', coalesce(l.locality, l.city),
    'city', l.city,
    'last_seen_at', l.last_seen
  ) into active_missing
  from lost_reports l
  where l.pet_id = p.id and l.status = 'approved'
  order by l.created_at desc limit 1;

  -- Strictly privacy-safe payload: NEVER returns owner phone, email, home address, or private medical records
  return json_build_object(
    'pet_id', p.id,
    'license_no', p.license_no,
    'name', case when coalesce(pps.show_pet_name, true) then p.name else 'Registered ' || p.species end,
    'species', p.species,
    'breed', p.breed,
    'color', p.color,
    'age', p.age,
    'gender', p.gender,
    'marks', case when coalesce(pps.show_distinctive_marks, true) then p.marks else null end,
    'general_location', case when coalesce(pps.show_general_location, true) then p.registered_location else null end,
    'photo_url', photos_arr[1],
    'photos', coalesce(photos_arr, '{}'),
    'owner_first_name', coalesce(owner_fn, 'the owner'),
    'is_missing', (p.status = 'missing' or active_missing is not null),
    'status', p.status,
    'missing_report', active_missing
  );
end $$;

create or replace function pet_public_lookup(query_code text) returns json
language plpgsql stable security definer set search_path = public as $$
declare
  norm text := upper(trim(coalesce(query_code, '')));
  p pets;
  q_code text;
  pps pet_privacy_settings;
  photos_arr text[];
  active_missing json;
  lr lost_reports;
begin
  if norm = '' then return null; end if;

  select * into p from pets where upper(license_no) = norm limit 1;
  if found then
    select code into q_code from qr_codes where pet_id = p.id and active order by created_at desc limit 1;
    select * into pps from pet_privacy_settings where pet_id = p.id;
    if coalesce(pps.show_photos, true) then
      select array_agg(pp.photo_url order by pp.sort_order asc) into photos_arr from pet_photos pp where pp.pet_id = p.id and pp.is_public;
      if photos_arr is null or array_length(photos_arr, 1) is null then
        if p.photo_url is not null then photos_arr := array[p.photo_url]; else photos_arr := '{}'; end if;
      end if;
    else
      photos_arr := '{}';
    end if;
    select json_build_object('id', l.id, 'report_code', l.report_code, 'last_seen_location', coalesce(l.locality, l.city), 'city', l.city, 'last_seen_at', l.last_seen)
      into active_missing from lost_reports l where l.pet_id = p.id and l.status = 'approved' order by l.created_at desc limit 1;
    return json_build_object(
      'pet_id', p.id,
      'license_no', p.license_no,
      'qr_code', q_code,
      'name', case when coalesce(pps.show_pet_name, true) then p.name else 'Registered ' || p.species end,
      'species', p.species,
      'breed', p.breed,
      'color', p.color,
      'marks', case when coalesce(pps.show_distinctive_marks, true) then p.marks else null end,
      'general_location', case when coalesce(pps.show_general_location, true) then p.registered_location else null end,
      'photos', coalesce(photos_arr, '{}'),
      'is_missing', (p.status = 'missing' or active_missing is not null),
      'status', p.status,
      'missing_report', active_missing
    );
  end if;

  select * into lr from lost_reports where upper(report_code) = norm and status in ('approved','reunited') limit 1;
  if found then
    return json_build_object(
      'pet_id', lr.pet_id,
      'license_no', lr.report_code,
      'qr_code', null,
      'name', coalesce(lr.pet_name, lr.species),
      'species', lr.species,
      'breed', lr.breed,
      'color', lr.color,
      'marks', lr.marks,
      'general_location', coalesce(lr.locality || ', ', '') || lr.city,
      'photos', coalesce(lr.photos, '{}'),
      'is_missing', lr.status = 'approved',
      'status', case when lr.status = 'reunited' then 'found_reunited' else 'missing' end,
      'lost_report_id', lr.id
    );
  end if;

  return null;
end $$;

-- ============ 4. MISSING PET REPORTS & INSTAGRAM-STYLE COMMUNITY FEED ============
create table if not exists missing_pet_reports (
  id uuid primary key default gen_random_uuid(),
  report_code text not null unique default 'PN-M-' || upper(encode(gen_random_bytes(3),'hex')),
  pet_id uuid not null references pets on delete cascade,
  owner_id uuid not null references profiles on delete cascade,
  lost_report_id uuid references lost_reports on delete set null,
  last_seen_location text not null,
  city text not null default 'Bengaluru',
  lat float8,
  lng float8,
  last_seen_at timestamptz not null,
  description text,
  contact_preference text not null default 'in_app_message' check (contact_preference in ('in_app_message','masked_relay','rescue_mediated')),
  additional_info text,
  photo_urls text[] not null default '{}',
  ai_generated_post jsonb,
  status text not null default 'pending_confirmation' check (status in ('draft','pending_confirmation','published','reunited','closed')),
  confirmed_by_owner boolean not null default false,
  confirmed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists missing_pet_posts (
  id uuid primary key default gen_random_uuid(),
  missing_report_id uuid references missing_pet_reports on delete set null,
  lost_report_id uuid references lost_reports on delete set null,
  pet_id uuid references pets on delete set null,
  owner_id uuid not null references profiles on delete cascade,
  license_no text,
  pet_name text,
  species text not null,
  breed text,
  missing_location text,
  city text,
  lat float8,
  lng float8,
  title text not null,
  caption text not null,
  hashtags text,
  ai_summary text,
  ai_provider text not null default 'owner',
  photo_urls text[] not null default '{}',
  qr_code text,
  status text not null default 'missing' check (status in ('missing','reunited','archived','flagged')),
  likes_count int not null default 0,
  comments_count int not null default 0,
  shares_count int not null default 0,
  published_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists idx_missing_posts_status_pub on missing_pet_posts (status, published_at desc);

create table if not exists post_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references missing_pet_posts on delete cascade,
  user_id uuid not null references profiles on delete cascade,
  author_name text not null default 'Community Member',
  body text not null,
  is_flagged boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists idx_post_comments_post on post_comments (post_id, created_at asc);

create table if not exists post_likes (
  post_id uuid not null references missing_pet_posts on delete cascade,
  user_id uuid not null references profiles on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create table if not exists saved_posts (
  post_id uuid not null references missing_pet_posts on delete cascade,
  user_id uuid not null references profiles on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create table if not exists post_shares (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references missing_pet_posts on delete cascade,
  user_id uuid references profiles on delete set null,
  channel text not null default 'link',
  created_at timestamptz not null default now()
);

create table if not exists post_abuse_reports (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references missing_pet_posts on delete cascade,
  reporter_id uuid not null references profiles on delete cascade,
  reason text not null,
  details text,
  status text not null default 'open' check (status in ('open','reviewed','dismissed')),
  created_at timestamptz not null default now()
);

-- Keep post engagement counts synced automatically
create or replace function sync_post_like_count() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    update missing_pet_posts set likes_count = likes_count + 1 where id = new.post_id;
  elsif tg_op = 'DELETE' then
    update missing_pet_posts set likes_count = greatest(0, likes_count - 1) where id = old.post_id;
  end if;
  return null;
end $$;
drop trigger if exists trg_post_like_count on post_likes;
create trigger trg_post_like_count after insert or delete on post_likes for each row execute function sync_post_like_count();

create or replace function sync_post_comment_count() returns trigger language plpgsql security definer set search_path = public as $$
declare p_owner uuid; p_name text;
begin
  if tg_op = 'INSERT' then
    update missing_pet_posts set comments_count = comments_count + 1 where id = new.post_id;
    select owner_id, pet_name into p_owner, p_name from missing_pet_posts where id = new.post_id;
    if p_owner is not null and p_owner <> new.user_id then
      perform send_notification(p_owner, 'post_comment', 'New comment on ' || coalesce(p_name, 'your missing pet') || ' post', left(new.body, 120), '/feed?post=' || new.post_id);
    end if;
  elsif tg_op = 'DELETE' then
    update missing_pet_posts set comments_count = greatest(0, comments_count - 1) where id = old.post_id;
  end if;
  return null;
end $$;
drop trigger if exists trg_post_comment_count on post_comments;
create trigger trg_post_comment_count after insert or delete on post_comments for each row execute function sync_post_comment_count();

create or replace function sync_post_share_count() returns trigger language plpgsql security definer set search_path = public as $$
begin
  update missing_pet_posts set shares_count = shares_count + 1 where id = new.post_id;
  return null;
end $$;
drop trigger if exists trg_post_share_count on post_shares;
create trigger trg_post_share_count after insert on post_shares for each row execute function sync_post_share_count();

-- ============ 5. FOUND PET REPORTS, AI MATCH VERIFICATION & RECOVERY RECORDS ============
create table if not exists found_pet_reports (
  id uuid primary key default gen_random_uuid(),
  report_code text not null unique default 'PN-FP-' || upper(encode(gen_random_bytes(3),'hex')),
  finder_id uuid references profiles on delete set null,
  pet_id uuid references pets on delete set null,
  missing_report_id uuid references missing_pet_reports on delete set null,
  found_report_id uuid references found_reports on delete set null,
  submission_method text not null default 'community_form' check (submission_method in ('qr_scan','pet_id_search','community_form')),
  species text not null default 'Dog',
  breed_guess text,
  color_description text,
  found_location text not null,
  city text not null default 'Bengaluru',
  lat float8,
  lng float8,
  found_at timestamptz not null default now(),
  description text,
  contact_preference text not null default 'in_app_message' check (contact_preference in ('in_app_message','phone_if_matched','email_if_matched')),
  finder_name text,
  finder_phone text,
  photo_urls text[] not null default '{}',
  ai_analysis jsonb,
  embedding vector(512),
  status text not null default 'submitted' check (status in ('submitted','under_review','matched','reunited','closed')),
  created_at timestamptz not null default now()
);
create index if not exists idx_found_pet_reports_finder on found_pet_reports (finder_id, created_at desc);

alter table ai_matches alter column lost_id drop not null;
alter table ai_matches alter column found_id drop not null;
alter table ai_matches add column if not exists pet_id uuid references pets on delete cascade;
alter table ai_matches add column if not exists found_pet_report_id uuid references found_pet_reports on delete cascade;
alter table ai_matches add column if not exists gemini_confidence float8;
alter table ai_matches add column if not exists gemini_analysis jsonb;
alter table ai_matches add column if not exists requires_manual_review boolean not null default true;
alter table ai_matches add column if not exists review_status text not null default 'pending_review';
alter table ai_matches add column if not exists reviewed_by uuid references profiles on delete set null;
alter table ai_matches add column if not exists reviewed_at timestamptz;
alter table ai_matches add column if not exists review_note text;

create table if not exists recovery_records (
  id uuid primary key default gen_random_uuid(),
  pet_id uuid references pets on delete set null,
  missing_report_id uuid references missing_pet_reports on delete set null,
  lost_report_id uuid references lost_reports on delete set null,
  found_pet_report_id uuid references found_pet_reports on delete set null,
  found_report_id uuid references found_reports on delete set null,
  ai_match_id uuid references ai_matches on delete set null,
  owner_id uuid not null references profiles on delete cascade,
  finder_id uuid references profiles on delete set null,
  recovery_method text not null check (recovery_method in ('ai_match','qr_scan','community_report','direct_owner')),
  notes text,
  reunited_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

-- Atomic QR found submission creating a separate found_pet_report without overwriting owner pet photos
create or replace function qr_submit_found(
  c text, flat float8 default null, flng float8 default null,
  floc text default null, fnote text default null,
  fname text default null, fphone text default null, fphotos text[] default '{}'
) returns json
language plpgsql security definer set search_path = public as $$
declare
  q qr_codes;
  p pets;
  fp_id uuid := gen_random_uuid();
  fp_code text := 'PN-FP-' || upper(encode(gen_random_bytes(3),'hex'));
  loc_str text;
begin
  select * into q from qr_codes where code = c and active;
  if not found then raise exception 'Invalid or inactive QR code'; end if;
  select * into p from pets where id = q.pet_id;

  loc_str := coalesce(nullif(trim(floc), ''), case when flat is not null then round(flat::numeric,3)::text || ', ' || round(flng::numeric,3)::text else 'Shared via QR scan' end);

  insert into found_pet_reports (
    id, report_code, finder_id, pet_id, submission_method, species, breed_guess, color_description,
    found_location, city, lat, lng, found_at, description, contact_preference, finder_name, finder_phone, photo_urls, status
  ) values (
    fp_id, fp_code, auth.uid(), p.id, 'qr_scan', p.species, p.breed, p.color,
    loc_str, coalesce(p.registered_location, 'Bengaluru'), round(flat::numeric,3), round(flng::numeric,3), now(),
    coalesce(fnote, 'Reported via QR tag scan'), 'phone_if_matched', fname, fphone, coalesce(fphotos, '{}'), 'submitted'
  );

  insert into qr_scans (qr_id, lat, lng, location_text, note, finder_name, finder_phone, photo_urls, found_report_id)
  values (q.id, round(flat::numeric,3), round(flng::numeric,3), loc_str, fnote, fname, fphone, coalesce(fphotos, '{}'), fp_id);

  perform send_notification(
    p.owner_id,
    'qr_found',
    'PETNOVA ALERT: ' || p.name || '''s QR tag was scanned & found!',
    coalesce(fname, 'A community finder') || ' submitted Found Report ' || fp_code || ' at ' || loc_str || '. Contact: ' || coalesce(fphone, 'in-app'),
    '/dashboard?tab=scans'
  );

  return json_build_object('ok', true, 'found_pet_report_id', fp_id, 'report_code', fp_code);
end $$;

-- Match a found_pet_report against missing pets & multi-angle pet_photos using pgvector cosine similarity
create or replace function match_found_pet_report(fpid uuid) returns json
language plpgsql security definer set search_path = public as $$
declare
  fp found_pet_reports;
  cand record;
  sim float8;
  best_sim float8;
  cat text;
  d float8;
  sc float8;
  m_id uuid;
  matches_arr jsonb := '[]'::jsonb;
begin
  select * into fp from found_pet_reports where id = fpid;
  if not found then return json_build_object('matches', '[]'::jsonb); end if;

  for cand in
    select p.id as pet_id, p.owner_id, p.name, p.species, p.breed, p.color, p.license_no, p.photo_url, p.embedding as pet_emb,
           m.id as missing_report_id, m.lost_report_id, m.last_seen_location, m.city, m.lat, m.lng
    from pets p
    join missing_pet_reports m on m.pet_id = p.id and m.status = 'published'
    left join pet_privacy_settings pps on pps.pet_id = p.id
    left join privacy_settings ups on ups.user_id = p.owner_id
    where coalesce(pps.allow_ai_matching, true) and coalesce(ups.allow_ai_matching, true)
      and lower(p.species) = lower(fp.species)
  loop
    best_sim := null;
    if fp.embedding is not null then
      select max(1 - (pp.embedding <=> fp.embedding)) into best_sim
      from pet_photos pp where pp.pet_id = cand.pet_id and pp.ai_accessible and pp.embedding is not null;

      if cand.pet_emb is not null then
        sim := 1 - (cand.pet_emb <=> fp.embedding);
        if best_sim is null or sim > best_sim then best_sim := sim; end if;
      end if;
    end if;

    if best_sim is null then best_sim := 0.55; end if;
    cat := match_category(best_sim);
    d := case when fp.lat is null or cand.lat is null then null else haversine_km(fp.lat, fp.lng, cand.lat, cand.lng) end;
    sc := 0.75 * best_sim + 0.15 * coalesce(greatest(0, 1 - d / 25), 0.5) + 0.10;

    if cat <> 'Low Similarity' or fp.pet_id = cand.pet_id then
      m_id := gen_random_uuid();
      insert into ai_matches (id, lost_id, found_id, pet_id, found_pet_report_id, similarity, distance_km, score, category, requires_manual_review, review_status)
      values (m_id, cand.lost_report_id, fp.found_report_id, cand.pet_id, fp.id, best_sim, d, sc, cat, true, 'pending_review');

      perform send_notification(
        cand.owner_id,
        'ai_match',
        'PETNOVA ALERT: Possible match for ' || cand.name || ' (' || coalesce(cand.license_no, '') || ')',
        'PETNOVA ALERT: A community user has submitted a photograph that may match your missing pet ' || cand.name || '. View the found-pet report and verify the match.',
        '/dashboard?tab=matches'
      );
      update found_pet_reports set status = 'matched' where id = fp.id;
    else
      m_id := null;
    end if;

    matches_arr := matches_arr || jsonb_build_object(
      'id', m_id,
      'pet_id', cand.pet_id,
      'pet_name', cand.name,
      'license_no', cand.license_no,
      'species', cand.species,
      'breed', cand.breed,
      'color', cand.color,
      'last_seen_location', cand.last_seen_location,
      'city', cand.city,
      'reference_photo', cand.photo_url,
      'similarity', best_sim,
      'distance_km', d,
      'score', sc,
      'category', cat,
      'requires_manual_review', true
    );
  end loop;

  return json_build_object('matches', matches_arr);
end $$;

-- Owner verification & recovery confirmation (atomic update + permanent recovery record)
create or replace function verify_ai_match(mid uuid, action_type text, note_text text default null) returns json
language plpgsql security definer set search_path = public as $$
declare
  m ai_matches;
  p_owner uuid;
  p_name text;
  fp found_pet_reports;
  rec_id uuid;
begin
  select * into m from ai_matches where id = mid;
  if not found then raise exception 'Match record not found'; end if;

  select owner_id, name into p_owner, p_name from pets where id = m.pet_id;
  if p_owner is null and m.lost_id is not null then
    select owner_id, pet_name into p_owner, p_name from lost_reports where id = m.lost_id;
  end if;
  if p_owner is distinct from auth.uid() then raise exception 'Only the registered pet owner can verify this match'; end if;

  if action_type = 'reject' then
    update ai_matches set review_status = 'rejected', reviewed_by = auth.uid(), reviewed_at = now(), review_note = note_text where id = mid;
    return json_build_object('ok', true, 'review_status', 'rejected');
  elsif action_type = 'request_info' then
    update ai_matches set review_status = 'info_requested', reviewed_by = auth.uid(), reviewed_at = now(), review_note = note_text where id = mid;
    if m.found_pet_report_id is not null then
      select * into fp from found_pet_reports where id = m.found_pet_report_id;
      if fp.finder_id is not null then
        perform send_notification(fp.finder_id, 'info_requested', 'Owner requested more info about ' || coalesce(p_name, 'their pet'),
          coalesce(note_text, 'Please share additional details or a clearer angle to help verify identity.'), '/dashboard?tab=messages');
      end if;
    end if;
    return json_build_object('ok', true, 'review_status', 'info_requested');
  elsif action_type = 'confirm_recovery' then
    rec_id := gen_random_uuid();
    update ai_matches set review_status = 'confirmed', reviewed_by = auth.uid(), reviewed_at = now(), review_note = coalesce(note_text, 'Confirmed by owner') where id = mid;
    if m.pet_id is not null then
      update pets set status = 'found_reunited' where id = m.pet_id;
      update missing_pet_reports set status = 'reunited' where pet_id = m.pet_id and status = 'published';
      update missing_pet_posts set status = 'reunited' where pet_id = m.pet_id and status = 'missing';
    end if;
    if m.lost_id is not null then
      update lost_reports set status = 'reunited' where id = m.lost_id;
      update missing_pet_posts set status = 'reunited' where lost_report_id = m.lost_id and status = 'missing';
    end if;
    if m.found_pet_report_id is not null then
      select * into fp from found_pet_reports where id = m.found_pet_report_id;
      update found_pet_reports set status = 'reunited' where id = m.found_pet_report_id;
    end if;
    if m.found_id is not null then
      update found_reports set status = 'reunited' where id = m.found_id;
    end if;
    insert into recovery_records (id, pet_id, lost_report_id, found_pet_report_id, found_report_id, ai_match_id, owner_id, finder_id, recovery_method, notes)
    values (rec_id, m.pet_id, m.lost_id, m.found_pet_report_id, m.found_id, mid, auth.uid(), fp.finder_id, 'ai_match', coalesce(note_text, 'Confirmed by owner'));

    if fp.finder_id is not null then
      perform send_notification(fp.finder_id, 'reunited', 'Reunion confirmed! ' || coalesce(p_name, 'The pet') || ' is home safe',
        'Thank you for helping reunite ' || coalesce(p_name, 'this pet') || ' with their family!', '/feed');
    end if;
    return json_build_object('ok', true, 'review_status', 'confirmed', 'recovery_id', rec_id);
  else
    raise exception 'Invalid verification action';
  end if;
end $$;

-- ============ 6. ROW LEVEL SECURITY FOR NEW TABLES ============
alter table privacy_settings enable row level security;
alter table data_deletion_requests enable row level security;
alter table audit_logs enable row level security;
alter table pet_photos enable row level security;
alter table pet_privacy_settings enable row level security;
alter table missing_pet_reports enable row level security;
alter table missing_pet_posts enable row level security;
alter table post_comments enable row level security;
alter table post_likes enable row level security;
alter table saved_posts enable row level security;
alter table post_shares enable row level security;
alter table post_abuse_reports enable row level security;
alter table found_pet_reports enable row level security;
alter table recovery_records enable row level security;

drop policy if exists "privacy_settings own" on privacy_settings;
create policy "privacy_settings own" on privacy_settings for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "deletion_requests own" on data_deletion_requests;
create policy "deletion_requests own" on data_deletion_requests for all using (user_id = auth.uid() or is_admin()) with check (user_id = auth.uid());

drop policy if exists "audit_logs admin read" on audit_logs;
create policy "audit_logs admin read" on audit_logs for select using (is_admin());
drop policy if exists "audit_logs auth insert" on audit_logs;
create policy "audit_logs auth insert" on audit_logs for insert with check (actor_id = auth.uid());

drop policy if exists "pet_photos read" on pet_photos;
create policy "pet_photos read" on pet_photos for select using (owner_id = auth.uid() or is_public or is_admin());
drop policy if exists "pet_photos owner write" on pet_photos;
create policy "pet_photos owner write" on pet_photos for all using (owner_id = auth.uid()) with check (owner_id = auth.uid() and is_verified());

drop policy if exists "pet_priv own" on pet_privacy_settings;
create policy "pet_priv own" on pet_privacy_settings for all
  using (exists (select 1 from pets p where p.id = pet_id and p.owner_id = auth.uid()) or is_admin())
  with check (exists (select 1 from pets p where p.id = pet_id and p.owner_id = auth.uid()));

drop policy if exists "missing_reports read" on missing_pet_reports;
create policy "missing_reports read" on missing_pet_reports for select using (owner_id = auth.uid() or status in ('published','reunited') or is_admin());
drop policy if exists "missing_reports owner write" on missing_pet_reports;
create policy "missing_reports owner write" on missing_pet_reports for all using (owner_id = auth.uid()) with check (owner_id = auth.uid() and is_verified());

drop policy if exists "missing_posts public read" on missing_pet_posts;
create policy "missing_posts public read" on missing_pet_posts for select using (status in ('missing','reunited') or owner_id = auth.uid() or is_admin());
drop policy if exists "missing_posts owner write" on missing_pet_posts;
create policy "missing_posts owner write" on missing_pet_posts for all using (owner_id = auth.uid() or is_admin()) with check (owner_id = auth.uid() and is_verified());

drop policy if exists "post_comments read" on post_comments;
create policy "post_comments read" on post_comments for select using (not is_flagged or user_id = auth.uid() or is_admin());
drop policy if exists "post_comments insert" on post_comments;
create policy "post_comments insert" on post_comments for insert with check (user_id = auth.uid() and is_verified());
drop policy if exists "post_comments delete" on post_comments;
create policy "post_comments delete" on post_comments for delete using (user_id = auth.uid() or is_admin());

drop policy if exists "post_likes read" on post_likes;
create policy "post_likes read" on post_likes for select using (true);
drop policy if exists "post_likes own" on post_likes;
create policy "post_likes own" on post_likes for all using (user_id = auth.uid()) with check (user_id = auth.uid() and is_verified());

drop policy if exists "saved_posts own" on saved_posts;
create policy "saved_posts own" on saved_posts for all using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "post_shares read" on post_shares;
create policy "post_shares read" on post_shares for select using (true);
drop policy if exists "post_shares insert" on post_shares;
create policy "post_shares insert" on post_shares for insert with check (true);

drop policy if exists "post_abuse insert" on post_abuse_reports;
create policy "post_abuse insert" on post_abuse_reports for insert with check (reporter_id = auth.uid() and is_verified());
drop policy if exists "post_abuse admin" on post_abuse_reports;
create policy "post_abuse admin" on post_abuse_reports for all using (is_admin() or reporter_id = auth.uid());

drop policy if exists "found_pet_reports read" on found_pet_reports;
create policy "found_pet_reports read" on found_pet_reports for select using (
  finder_id = auth.uid()
  or is_admin()
  or exists (select 1 from pets p where p.id = pet_id and p.owner_id = auth.uid())
  or exists (select 1 from ai_matches m join pets p on p.id = m.pet_id where m.found_pet_report_id = found_pet_reports.id and p.owner_id = auth.uid())
  or status in ('submitted','matched','reunited')
);
drop policy if exists "found_pet_reports insert" on found_pet_reports;
create policy "found_pet_reports insert" on found_pet_reports for insert with check (finder_id = auth.uid() and is_verified());
drop policy if exists "found_pet_reports update" on found_pet_reports;
create policy "found_pet_reports update" on found_pet_reports for update using (finder_id = auth.uid() or is_admin());

drop policy if exists "ai_matches owner read_all" on ai_matches;
create policy "ai_matches owner read_all" on ai_matches for select using (
  is_admin()
  or exists (select 1 from lost_reports l where l.id = lost_id and l.owner_id = auth.uid())
  or exists (select 1 from pets p where p.id = pet_id and p.owner_id = auth.uid())
);

drop policy if exists "recovery_records read" on recovery_records;
create policy "recovery_records read" on recovery_records for select using (true);
drop policy if exists "recovery_records owner insert" on recovery_records;
create policy "recovery_records owner insert" on recovery_records for insert with check (owner_id = auth.uid() and is_verified());

grant select on all tables in schema public to anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
