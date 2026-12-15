-- PetNova migration 003: AI camera identification & recovery
-- Run once in the Supabase SQL Editor. Additive and idempotent.
-- Reuses the existing pgvector(512) embeddings, ai_matches, found_reports,
-- found_pet_reports, notifications and send-push infrastructure. No new app tables.

-- 1. Found reports created from a camera capture ---------------------------------
alter table found_pet_reports drop constraint if exists found_pet_reports_submission_method_check;
alter table found_pet_reports add constraint found_pet_reports_submission_method_check
  check (submission_method in ('qr_scan', 'pet_id_search', 'community_form', 'camera_capture'));
alter table found_pet_reports add column if not exists camera_capture_id text;

-- 2. Match records: provenance and the new visual-similarity categories ----------
alter table ai_matches add column if not exists match_source text not null default 'legacy';
alter table ai_matches drop constraint if exists ai_matches_match_source_check;
alter table ai_matches add constraint ai_matches_match_source_check
  check (match_source in ('legacy', 'camera_capture', 'qr_scan', 'community_form'));
alter table ai_matches drop constraint if exists ai_matches_category_check;
alter table ai_matches add constraint ai_matches_category_check
  check (category in ('High Potential Match', 'Possible Match', 'Low Similarity',
                      'Very high visual similarity', 'High visual similarity', 'Potential match'));
create index if not exists idx_ai_matches_source on ai_matches (match_source, created_at desc);
create index if not exists idx_ai_matches_pet_report on ai_matches (pet_id, found_pet_report_id);

-- 3. Notification delivery tracking (pending / sent / read / failed) ------------
alter table notifications add column if not exists delivery_status text not null default 'pending';
alter table notifications drop constraint if exists notifications_delivery_status_check;
alter table notifications add constraint notifications_delivery_status_check
  check (delivery_status in ('pending', 'sent', 'read', 'failed'));
alter table notifications add column if not exists delivered_at timestamptz;
alter table notifications add column if not exists last_error text;
alter table notifications add column if not exists dedupe_key text;
alter table notifications add column if not exists photo_url text;
create unique index if not exists notifications_dedupe_key_idx
  on notifications (user_id, dedupe_key) where dedupe_key is not null;
create index if not exists notifications_delivery_idx on notifications (delivery_status, created_at desc);

-- Owners may still mark a notification read / delete it, but cannot forge delivery state.
revoke update (delivery_status, delivered_at, last_error) on notifications from authenticated;
revoke update (delivery_status, delivered_at, last_error) on notifications from anon;

-- 4. Guest-safe identification RPC ----------------------------------------------
-- Returns only public-safe fields. Reads pet photos / pets / lost reports through
-- SECURITY DEFINER so anon clients never receive embeddings or private owner data.
create or replace function identify_pet_candidates(
  query_embedding vector(512),
  query_species text default null,
  lim int default 10,
  min_similarity float8 default 0.50
) returns json
language plpgsql security definer set search_path = public
as $$
declare
  result json;
begin
  with candidates as (
    select
      p.id as pet_id,
      case when coalesce(pps.show_pet_name, true) then p.name else 'Pet' end as pet_name,
      p.species, p.breed, p.color, ph.photo_url, p.license_no,
      (select q.code from qr_codes q where q.pet_id = p.id and q.active limit 1) as qr_code,
      lr.id as lost_report_id, lr.report_code, lr.status as lost_status,
      lr.locality as last_seen_location, lr.city, lr.last_seen,
      (1 - (ph.embedding <=> query_embedding)) as similarity,
      'registered_pet' as source
    from pet_photos ph
    join pets p on p.id = ph.pet_id
    left join pet_privacy_settings pps on pps.pet_id = p.id
    left join privacy_settings ups on ups.user_id = p.owner_id
    left join lost_reports lr on lr.pet_id = p.id and lr.status = 'approved'
    where ph.embedding is not null
      and ph.ai_accessible
      and ph.is_public
      and coalesce(pps.show_photos, true)
      and coalesce(pps.allow_ai_matching, true)
      and coalesce(ups.allow_ai_matching, true)
      and (query_species is null or lower(p.species) = lower(query_species))

    union all

    select
      p.id as pet_id,
      case when coalesce(pps.show_pet_name, true) then p.name else 'Pet' end as pet_name,
      p.species, p.breed, p.color, p.photo_url, p.license_no,
      (select q.code from qr_codes q where q.pet_id = p.id and q.active limit 1) as qr_code,
      lr.id as lost_report_id, lr.report_code, lr.status as lost_status,
      lr.locality as last_seen_location, lr.city, lr.last_seen,
      (1 - (p.embedding <=> query_embedding)) as similarity,
      'registered_pet' as source
    from pets p
    left join pet_privacy_settings pps on pps.pet_id = p.id
    left join privacy_settings ups on ups.user_id = p.owner_id
    left join lost_reports lr on lr.pet_id = p.id and lr.status = 'approved'
    where p.embedding is not null
      and coalesce(pps.show_photos, true)
      and coalesce(pps.allow_ai_matching, true)
      and coalesce(ups.allow_ai_matching, true)
      and not exists (
        select 1 from pet_photos pp
        where pp.pet_id = p.id and pp.ai_accessible and pp.is_public and pp.embedding is not null
      )
      and (query_species is null or lower(p.species) = lower(query_species))

    union all

    select
      null as pet_id, lr.pet_name, lr.species, lr.breed, lr.color,
      case when cardinality(lr.photos) > 0 then lr.photos[1] else null end as photo_url,
      null as license_no, null as qr_code,
      lr.id as lost_report_id, lr.report_code, lr.status as lost_status,
      lr.locality as last_seen_location, lr.city, lr.last_seen,
      (1 - (lr.embedding <=> query_embedding)) as similarity,
      'lost_report' as source
    from lost_reports lr
    where lr.status = 'approved'
      and lr.embedding is not null
      and lr.pet_id is null
      and (query_species is null or lower(lr.species) = lower(query_species))
  ),
  best_per_pet as (
    select distinct on (coalesce(pet_id::text, lost_report_id::text)) *,
      case when similarity >= 0.80 then 'Very high visual similarity'
           when similarity >= 0.65 then 'High visual similarity'
           when similarity >= 0.50 then 'Potential match'
           else 'Below threshold' end as category
    from candidates
    where similarity >= min_similarity
    order by coalesce(pet_id::text, lost_report_id::text), similarity desc
  )
  select coalesce(json_agg(json_build_object(
      'pet_id', pet_id,
      'pet_name', pet_name,
      'species', species,
      'breed', breed,
      'color', color,
      'photo_url', photo_url,
      'license_no', license_no,
      'qr_code', qr_code,
      'lost_report_id', lost_report_id,
      'report_code', report_code,
      'lost_status', lost_status,
      'last_seen_location', last_seen_location,
      'city', city,
      'last_seen_at', last_seen,
      'similarity', round(similarity::numeric, 4)::float8,
      'similarity_percent', round((similarity * 100)::numeric)::int,
      'category', category,
      'source', source,
      'requires_manual_review', true
    ) order by similarity desc), '[]'::json)
  into result
  from (select * from best_per_pet order by similarity desc limit greatest(1, least(lim, 10))) ranked;

  return result;
end $$;

grant execute on function identify_pet_candidates(vector, text, int, float8) to anon, authenticated;

-- 5. After the finder confirms a camera report: link matches and notify owners ----
create or replace function process_camera_found_report(fpid uuid, candidates jsonb default '[]'::jsonb)
returns json
language plpgsql security definer set search_path = public
as $$
declare
  fr found_pet_reports%rowtype;
  c jsonb;
  v_pet pets%rowtype;
  v_owner uuid;
  v_pet_id uuid;
  v_lost_id uuid;
  v_sim float8;
  v_cat text;
  v_link text;
  v_key text;
  v_count int;
  notified int := 0;
begin
  select * into fr from found_pet_reports where id = fpid;
  if not found then raise exception 'Found report not found'; end if;
  if fr.finder_id is distinct from auth.uid() then raise exception 'Not allowed to process this report'; end if;
  if not is_verified() then raise exception 'Verify your e-mail address first'; end if;

  for c in select * from jsonb_array_elements(coalesce(candidates, '[]'::jsonb)) loop
    v_sim := coalesce((c ->> 'similarity')::float8, 0);
    if v_sim <= 0.50 then continue; end if;

    v_pet_id := nullif(c ->> 'pet_id', '')::uuid;
    v_lost_id := nullif(c ->> 'lost_report_id', '')::uuid;
    v_owner := null;

    if v_pet_id is not null then
      select * into v_pet from pets where id = v_pet_id;
      if not found then continue; end if;
      if not coalesce((select allow_ai_matching from pet_privacy_settings where pet_id = v_pet_id), true) then continue; end if;
      if not coalesce((select allow_ai_matching from privacy_settings where user_id = v_pet.owner_id), true) then continue; end if;
      v_owner := v_pet.owner_id;
    elsif v_lost_id is not null then
      select owner_id into v_owner from lost_reports where id = v_lost_id;
    end if;

    if v_owner is null or v_owner = auth.uid() then continue; end if;

    v_cat := case when v_sim >= 0.80 then 'Very high visual similarity'
                  when v_sim >= 0.65 then 'High visual similarity'
                  else 'Potential match' end;

    insert into ai_matches
      (pet_id, lost_id, found_id, found_pet_report_id, similarity, score, category,
       requires_manual_review, review_status, match_source)
    values
      (v_pet_id, v_lost_id, fr.found_report_id, fpid, v_sim, v_sim, v_cat,
       true, 'pending_review', 'camera_capture')
    on conflict do nothing;

    v_link := '/dashboard?tab=ai_found_matches&report=' || fpid::text;
    v_key := 'camera:' || fpid::text || ':' || coalesce(v_pet_id::text, v_lost_id::text, '');
    insert into notifications (user_id, type, title, body, link, dedupe_key, photo_url)
    values (
      v_owner,
      'camera_found_match',
      'Potential Match Found! A pet similar to your registered pet has been reported as found.',
      'Visual similarity ' || (round((v_sim * 100)::numeric))::text || '%. Found near ' || coalesce(fr.found_location, 'an unspecified location')
        || ' on ' || to_char(fr.found_at, 'DD Mon YYYY') || '. Report ' || fr.report_code
        || '. This is a visual hint, not a confirmed identity - open the secure link to review or contact the finder.',
      v_link,
      v_key,
      nullif(c ->> 'photo_url', '')
    )
    on conflict (user_id, dedupe_key) where dedupe_key is not null do nothing;
    get diagnostics v_count = row_count;
    if v_count > 0 then notified := notified + 1; end if;
  end loop;

  update found_pet_reports set status = 'matched' where id = fpid and status = 'submitted';
  return json_build_object('report_code', fr.report_code, 'notified', notified);
end $$;

grant execute on function process_camera_found_report(uuid, jsonb) to authenticated;

-- 6. Mark read: keep delivery status intact -------------------------------------
create or replace function mark_notification_read(nid uuid)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  v_count int;
begin
  update notifications
     set read = true,
         delivery_status = case when delivery_status = 'pending' then 'read' else delivery_status end
   where id = nid and user_id = auth.uid();
  get diagnostics v_count = row_count;
  return v_count > 0;
end $$;

grant execute on function mark_notification_read(uuid) to authenticated;
