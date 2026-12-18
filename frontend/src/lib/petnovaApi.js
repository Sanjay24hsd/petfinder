import { supabase } from './supabase';
import { toVector } from './ai';
import { haversine } from './util';

export function isMigrationRequiredError(err) {
  if (!err) return false;
  const msg = String(err.message || err.details || err.hint || err);
  const code = String(err.code || '');
  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    code === '42883' ||
    code === '42703' ||
    /does not exist|schema cache|could not find the (table|function)/i.test(msg)
  );
}

export const MIGRATION_HINT =
  'Run backend/supabase/migrations/002_migrate_petnova_features.sql in your Supabase SQL Editor to enable this upgraded feature.';

export async function logAuditEvent({ actorId, action, resourceType, resourceId = null, details = null }) {
  if (!actorId) return;
  await supabase.from('audit_logs').insert({
    actor_id: actorId,
    action,
    resource_type: resourceType,
    resource_id: resourceId ? String(resourceId) : null,
    details,
  }).then(() => {}, () => {});
}

// ============ PETS, MULTI-ANGLE PHOTOS & PET PRIVACY ============
export async function listOwnerPetsFull(ownerId) {
  const { data: pets, error } = await supabase
    .from('pets')
    .select('*')
    .eq('owner_id', ownerId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  if (!pets?.length) return [];

  const petIds = pets.map((p) => p.id);
  const [photosRes, privRes, qrRes] = await Promise.all([
    supabase.from('pet_photos').select('*').in('pet_id', petIds).order('sort_order', { ascending: true }),
    supabase.from('pet_privacy_settings').select('*').in('pet_id', petIds),
    supabase.from('qr_codes').select('*').in('pet_id', petIds).eq('active', true).order('created_at', { ascending: false }),
  ]);

  const photosMap = new Map();
  if (!photosRes.error) {
    for (const ph of photosRes.data || []) {
      if (!photosMap.has(ph.pet_id)) photosMap.set(ph.pet_id, []);
      photosMap.get(ph.pet_id).push(ph);
    }
  }
  const privMap = new Map();
  if (!privRes.error) {
    for (const pr of privRes.data || []) privMap.set(pr.pet_id, pr);
  }
  const qrMap = new Map();
  for (const q of qrRes.data || []) {
    if (!qrMap.has(q.pet_id)) qrMap.set(q.pet_id, q);
  }

  return pets.map((p) => ({
    ...p,
    status: p.status || 'registered',
    photos: photosMap.get(p.id) || (p.photo_url ? [{ id: 'primary', angle: 'front_view', photo_url: p.photo_url, is_public: true, ai_accessible: true }] : []),
    privacy: privMap.get(p.id) || {
      show_pet_name: true,
      show_photos: true,
      show_distinctive_marks: true,
      show_general_location: true,
      allow_ai_matching: true,
      show_owner_first_name_on_qr: true,
    },
    qr: qrMap.get(p.id) || null,
  }));
}

export async function addPetPhotosBatch({ petId, ownerId, items, replaceAngle = false }) {
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (replaceAngle && it.angle && it.angle !== 'other') {
      await supabase.from('pet_photos').delete().eq('pet_id', petId).eq('owner_id', ownerId).eq('angle', it.angle);
    }
    const { error } = await supabase.from('pet_photos').insert({
      pet_id: petId,
      owner_id: ownerId,
      angle: it.angle || 'other',
      photo_url: it.photo_url,
      embedding: it.embedding ? toVector(it.embedding) : null,
      is_public: it.is_public !== false,
      ai_accessible: it.ai_accessible !== false,
      sort_order: i,
    });
    if (error && !isMigrationRequiredError(error)) throw error;
  }
}

export async function updatePetPrivacySettings(petId, privacy) {
  const { error } = await supabase
    .from('pet_privacy_settings')
    .upsert({ pet_id: petId, ...privacy, updated_at: new Date().toISOString() }, { onConflict: 'pet_id' });
  if (error) throw error;
}

// ============ QR LOOKUP, ROTATION & PUBLIC PET ID SEARCH ============
export async function lookupQrPublic(code) {
  const { data, error } = await supabase.rpc('qr_lookup_full', { c: code });
  if (!error) return data || null;
  if (!isMigrationRequiredError(error)) throw error;

  // Backward-compatible fallback to v2 qr_lookup RPC
  const { data: legacy } = await supabase.rpc('qr_lookup', { c: code });
  const row = legacy?.[0];
  if (!row) return null;
  return {
    ...row,
    photos: row.photo_url ? [row.photo_url] : [],
    is_missing: false,
    status: 'registered',
  };
}

export async function lookupPetByCodePublic(queryCode) {
  const { data, error } = await supabase.rpc('pet_public_lookup', { query_code: queryCode });
  if (!error) return data || null;
  if (!isMigrationRequiredError(error)) throw error;

  // Backward-compatible fallback to license_lookup RPC
  const { data: qrCode } = await supabase.rpc('license_lookup', { l: queryCode });
  if (!qrCode) return null;
  const info = await lookupQrPublic(qrCode);
  return info ? { ...info, qr_code: qrCode } : null;
}

export async function rotateQrCodeRpc(qrId) {
  const { data, error } = await supabase.rpc('rotate_qr_code', { qid: qrId });
  if (error) throw error;
  return data?.[0] || null;
}

export async function submitQrFoundReport({ code, lat, lng, locationText, note, finderName, finderPhone, photoUrls = [] }) {
  const { data, error } = await supabase.rpc('qr_submit_found', {
    c: code,
    flat: lat ?? null,
    flng: lng ?? null,
    floc: locationText || null,
    fnote: note || null,
    fname: finderName,
    fphone: finderPhone,
    fphotos: photoUrls,
  });
  if (!error) return data;
  if (!isMigrationRequiredError(error)) throw error;

  // Fallback to existing qr_report_found
  const { error: legacyErr } = await supabase.rpc('qr_report_found', {
    c: code,
    flat: lat ?? null,
    flng: lng ?? null,
    fnote: note || '',
    fname: finderName,
    fphone: finderPhone,
  });
  if (legacyErr) throw legacyErr;
  return { ok: true };
}

// ============ MISSING PET REPORTS & CONFIRMATION-GATED PUBLISHING ============
export async function createMissingDraft({
  pet,
  ownerId,
  lastSeenLocation,
  city,
  lat,
  lng,
  lastSeenAt,
  description,
  contactPreference,
  additionalInfo,
  photoUrls,
  aiGeneratedPost,
}) {
  const { data, error } = await supabase
    .from('missing_pet_reports')
    .insert({
      pet_id: pet.id,
      owner_id: ownerId,
      last_seen_location: lastSeenLocation,
      city: city || 'Bengaluru',
      lat: lat ?? null,
      lng: lng ?? null,
      last_seen_at: lastSeenAt,
      description: description || null,
      contact_preference: contactPreference || 'in_app_message',
      additional_info: additionalInfo || null,
      photo_urls: photoUrls,
      ai_generated_post: aiGeneratedPost || null,
      status: 'pending_confirmation',
      confirmed_by_owner: false,
    })
    .select()
    .single();
  if (error) {
    if (isMigrationRequiredError(error)) {
      return {
        id: null,
        _fallback_core: true,
        pet_id: pet.id,
        owner_id: ownerId,
        last_seen_location: lastSeenLocation,
        city: city || 'Bengaluru',
        lat: lat ?? null,
        lng: lng ?? null,
        last_seen_at: lastSeenAt,
        description: description || null,
        contact_preference: contactPreference || 'in_app_message',
        additional_info: additionalInfo || null,
        photo_urls: photoUrls,
        ai_generated_post: aiGeneratedPost || null,
        status: 'pending_confirmation',
        confirmed_by_owner: false,
      };
    }
    throw error;
  }
  return data;
}

export async function confirmAndPublishMissingPost({
  draft,
  pet,
  ownerId,
  title,
  caption,
  hashtags,
  aiSummary,
  aiProvider,
  photoUrls,
  qrCode,
  contactName,
  contactPhone,
  allowSocialPromotion = true,
  shareContactInCampaigns = false,
}) {
  // 1. Insert public lost_report so existing maps, sightings, posters, and pgvector matching work seamlessly
  const embedding = pet.embedding || null;
  const baseLost = {
    owner_id: ownerId,
    pet_id: pet.id,
    pet_name: pet.name,
    species: pet.species,
    breed: pet.breed || null,
    age: pet.age || null,
    gender: pet.gender || null,
    color: pet.color || null,
    marks: pet.marks || null,
    microchip: pet.microchip || null,
    last_seen: draft.last_seen_at,
    city: draft.city || 'Bengaluru',
    locality: draft.last_seen_location,
    lat: draft.lat ?? null,
    lng: draft.lng ?? null,
    photos: photoUrls,
    description: caption,
    embedding,
    status: 'approved',
  };
  let { data: lostRow, error: lostErr } = await supabase
    .from('lost_reports')
    .insert({ ...baseLost, allow_social_promotion: Boolean(allowSocialPromotion), share_contact_in_campaigns: Boolean(shareContactInCampaigns) })
    .select()
    .single();
  if (lostErr && isMigrationRequiredError(lostErr)) {
    ({ data: lostRow, error: lostErr } = await supabase.from('lost_reports').insert(baseLost).select().single());
  }
  if (lostErr) throw lostErr;

  if (contactName || contactPhone) {
    await supabase.from('report_private').insert({
      kind: 'lost',
      report_id: lostRow.id,
      user_id: ownerId,
      contact_name: contactName || 'Owner',
      contact_phone: contactPhone || '',
    });
  }

  // 2. Trigger existing pgvector matching & community broadcast
  await supabase.rpc('process_lost_report', { lid: lostRow.id }).then(() => {}, () => {});

  // 3. Update pet status -> missing & mark missing_pet_reports -> published (graceful if migration 002 pending)
  const { error: petStatusErr } = await supabase.from('pets').update({ status: 'missing' }).eq('id', pet.id).eq('owner_id', ownerId);
  if (petStatusErr && !isMigrationRequiredError(petStatusErr)) throw petStatusErr;

  if (draft?.id && !draft?._fallback_core) {
    const { error: repUpdErr } = await supabase
      .from('missing_pet_reports')
      .update({
        lost_report_id: lostRow.id,
        photo_urls: photoUrls,
        status: 'published',
        confirmed_by_owner: true,
        confirmed_at: new Date().toISOString(),
      })
      .eq('id', draft.id)
      .eq('owner_id', ownerId);
    if (repUpdErr && !isMigrationRequiredError(repUpdErr)) throw repUpdErr;
  }

  // 4. Create Instagram-style Community Feed post
  const { data: postRow, error: postErr } = await supabase
    .from('missing_pet_posts')
    .insert({
      missing_report_id: draft?.id || null,
      lost_report_id: lostRow.id,
      pet_id: pet.id,
      owner_id: ownerId,
      license_no: pet.license_no || null,
      pet_name: pet.name,
      species: pet.species,
      breed: pet.breed || null,
      missing_location: draft.last_seen_location,
      city: draft.city || 'Bengaluru',
      lat: draft.lat ?? null,
      lng: draft.lng ?? null,
      title,
      caption,
      hashtags: hashtags || null,
      ai_summary: aiSummary || null,
      ai_provider: aiProvider || 'owner',
      photo_urls: photoUrls,
      qr_code: qrCode || null,
      status: 'missing',
    })
    .select()
    .single();
  if (postErr) {
    if (isMigrationRequiredError(postErr)) {
      return { post: null, lost_report: lostRow, fallback_core: true };
    }
    throw postErr;
  }

  return { post: postRow, lost_report: lostRow };
}

// ============ COMMUNITY FEED ============
export async function fetchCommunityFeed({ page = 1, limit = 8, search = '', species = 'All', location = '', status = 'all', sort = 'latest', origin = null, mineOwnerId = null, userId = null } = {}) {
  let q = supabase.from('missing_pet_posts').select('*', { count: 'exact' });
  if (status === 'missing' || status === 'reunited') {
    q = q.eq('status', status);
  } else {
    q = q.in('status', ['missing', 'reunited']);
  }
  if (species && species !== 'All') {
    q = q.eq('species', species);
  }
  if (mineOwnerId) {
    q = q.eq('owner_id', mineOwnerId);
  }

  const from = (page - 1) * limit;
  const to = from + limit - 1;
  q = q.order('published_at', { ascending: false }).range(from, to);

  const { data, error, count } = await q;
  if (error) {
    if (!isMigrationRequiredError(error)) throw error;

    // Fallback to core lost_reports table when Migration 002 is not yet applied
    let lq = supabase.from('lost_reports').select('*', { count: 'exact' });
    if (status === 'missing') lq = lq.eq('status', 'approved');
    else if (status === 'reunited') lq = lq.eq('status', 'reunited');
    else lq = lq.in('status', ['approved', 'reunited']);
    if (species && species !== 'All') lq = lq.eq('species', species);
    if (mineOwnerId) lq = lq.eq('owner_id', mineOwnerId);
    lq = lq.order('created_at', { ascending: false }).range(from, to);

    const lRes = await lq;
    if (lRes.error) throw lRes.error;

    const sLowFb = search.trim().toLowerCase();
    const locLowFb = location.trim().toLowerCase();
    let fbRows = lRes.data || [];
    if (sLowFb) {
      fbRows = fbRows.filter((r) =>
        `${r.pet_name || ''} ${r.breed || ''} ${r.report_code || ''} ${r.description || ''} ${r.locality || ''}`
          .toLowerCase()
          .includes(sLowFb)
      );
    }
    if (locLowFb) {
      fbRows = fbRows.filter((r) => `${r.city || ''} ${r.locality || ''}`.toLowerCase().includes(locLowFb));
    }

    let fbPosts = fbRows.map((r) => ({
      id: r.id,
      lost_report_id: r.id,
      pet_id: r.pet_id,
      owner_id: r.owner_id,
      license_no: r.report_code || null,
      pet_name: r.pet_name || r.species,
      species: r.species,
      breed: r.breed,
      missing_location: r.locality || r.city,
      city: r.city,
      lat: r.lat,
      lng: r.lng,
      title: `MISSING ${String(r.species || 'PET').toUpperCase()}: ${r.pet_name || r.species}`,
      caption: r.description || '',
      hashtags: null,
      photo_urls: r.photos || [],
      photos: r.photos || [],
      qr_code: null,
      status: r.status === 'reunited' ? 'reunited' : 'missing',
      likes_count: 0,
      comments_count: 0,
      shares_count: 0,
      published_at: r.created_at,
      distance_km: origin && r.lat != null && r.lng != null ? haversine(origin[0], origin[1], r.lat, r.lng) : null,
      liked_by_me: false,
      saved_by_me: false,
      is_owner: userId === r.owner_id,
      qr_identify_path: `/pets/lost/${r.id}`,
      _fallback_core: true,
    }));

    if (sort === 'nearby' && origin) {
      fbPosts.sort((a, b) => (a.distance_km ?? 9999) - (b.distance_km ?? 9999));
    }

    return {
      posts: fbPosts,
      total: lRes.count || fbPosts.length,
      has_more: from + (lRes.data?.length || 0) < (lRes.count || 0),
      fallback_core: true,
    };
  }

  let rows = data || [];
  const sLow = search.trim().toLowerCase();
  const locLow = location.trim().toLowerCase();
  if (sLow) {
    rows = rows.filter((p) =>
      `${p.pet_name || ''} ${p.breed || ''} ${p.license_no || ''} ${p.caption || ''} ${p.missing_location || ''}`
        .toLowerCase()
        .includes(sLow)
    );
  }
  if (locLow) {
    rows = rows.filter((p) => `${p.city || ''} ${p.missing_location || ''}`.toLowerCase().includes(locLow));
  }

  let likedIds = new Set();
  let savedIds = new Set();
  if (userId && rows.length) {
    const pids = rows.map((r) => r.id);
    const [lRes, sRes] = await Promise.all([
      supabase.from('post_likes').select('post_id').eq('user_id', userId).in('post_id', pids),
      supabase.from('saved_posts').select('post_id').eq('user_id', userId).in('post_id', pids),
    ]);
    for (const x of lRes.data || []) likedIds.add(x.post_id);
    for (const x of sRes.data || []) savedIds.add(x.post_id);
  }

  let posts = rows.map((r) => ({
    ...r,
    photos: r.photo_urls || [],
    distance_km: origin && r.lat != null && r.lng != null ? haversine(origin[0], origin[1], r.lat, r.lng) : null,
    liked_by_me: likedIds.has(r.id),
    saved_by_me: savedIds.has(r.id),
    is_owner: userId === r.owner_id,
    qr_identify_path: r.qr_code ? `/pet/identify/${r.qr_code}` : null,
  }));

  if (sort === 'nearby' && origin) {
    posts.sort((a, b) => (a.distance_km ?? 9999) - (b.distance_km ?? 9999));
  }

  return {
    posts,
    total: count || posts.length,
    has_more: from + (data?.length || 0) < (count || 0),
  };
}

export async function ensureUserProfile() {
  const { data, error } = await supabase.rpc('ensure_profile');
  if (error) {
    if (isMigrationRequiredError(error)) {
      throw new Error(
        'Your user profile row is missing in the database. Run backend/supabase/migrations/004_ensure_profile_rpc.sql in your Supabase SQL Editor once to backfill your profile.'
      );
    }
    throw error;
  }
  return data;
}

// ============ FOUND PET SUBMISSION & AI MATCHING ============
export async function submitFoundPetReportFull({
  finderId,
  submissionMethod,
  petId,
  species,
  breedGuess,
  colorDescription,
  foundLocation,
  city,
  lat,
  lng,
  foundAt,
  description,
  contactPreference,
  finderName,
  finderPhone,
  photoUrls,
  aiAnalysis,
  embedding,
  cameraMatches = null,
}) {
  // 1. Insert into standard found_reports so existing map, search, and process_found_report work
  const insertLegacyFound = () =>
    supabase
      .from('found_reports')
      .insert({
        owner_id: finderId,
        species,
        breed: breedGuess || null,
        color: colorDescription || null,
        condition: 'Found',
        has_pet: true,
        found_at: foundAt,
        city: city || 'Bengaluru',
        locality: foundLocation,
        lat: lat ?? null,
        lng: lng ?? null,
        photos: photoUrls,
        description: description || null,
        embedding: embedding ? toVector(embedding) : null,
        status: 'approved',
      })
      .select()
      .single();

  let { data: legacyFound, error: lfErr } = await insertLegacyFound();
  if (lfErr && /found_reports_owner_id_fkey|foreign key/i.test(String(lfErr.message || lfErr.details || ''))) {
    await ensureUserProfile();
    ({ data: legacyFound, error: lfErr } = await insertLegacyFound());
  }
  if (lfErr) throw lfErr;

  await supabase.from('report_private').insert({
    kind: 'found',
    report_id: legacyFound.id,
    user_id: finderId,
    contact_name: finderName || 'Finder',
    contact_phone: finderPhone || '',
  });

  // 2. Create separate found_pet_reports record (never overwrites owner pet photos)
  const { data: fpRow, error: fpErr } = await supabase
    .from('found_pet_reports')
    .insert({
      finder_id: finderId,
      pet_id: petId || null,
      found_report_id: legacyFound.id,
      submission_method: submissionMethod || 'community_form',
      species,
      breed_guess: breedGuess || null,
      color_description: colorDescription || null,
      found_location: foundLocation,
      city: city || 'Bengaluru',
      lat: lat ?? null,
      lng: lng ?? null,
      found_at: foundAt,
      description: description || null,
      contact_preference: contactPreference || 'in_app_message',
      finder_name: finderName || null,
      finder_phone: finderPhone || null,
      photo_urls: photoUrls,
      ai_analysis: aiAnalysis || null,
      embedding: embedding ? toVector(embedding) : null,
      status: 'submitted',
    })
    .select()
    .single();
  if (fpErr) {
    if (isMigrationRequiredError(fpErr)) {
      await supabase.rpc('process_found_report', { fid: legacyFound.id }).then(() => {}, () => {});
      return {
        found_pet_report: null,
        found_report: legacyFound,
        matches: [],
        camera_result: null,
        fallback_core: true,
      };
    }
    throw fpErr;
  }

  // 3. Run matching. Camera captures already carry a ranked, privacy-safe candidate
  //    list from /identify-pet, so they use the dedicated camera RPC instead of
  //    re-running the legacy matchers and sending duplicate notifications.
  let matches = [];
  let cameraResult = null;
  if (submissionMethod === 'camera_capture') {
    const { data, error: camErr } = await supabase.rpc('process_camera_found_report', {
      fpid: fpRow.id,
      candidates: cameraMatches || [],
    });
    if (camErr && !isMigrationRequiredError(camErr)) throw camErr;
    cameraResult = data || null;
  } else {
    await supabase.rpc('process_found_report', { fid: legacyFound.id }).then(() => {}, () => {});
    const { data: matchData } = await supabase.rpc('match_found_pet_report', { fpid: fpRow.id });
    matches = matchData?.matches || [];
  }

  return {
    found_pet_report: fpRow,
    found_report: legacyFound,
    matches,
    camera_result: cameraResult,
  };
}

export async function verifyMatchAction({ matchId, action, note }) {
  const { data, error } = await supabase.rpc('verify_ai_match', {
    mid: matchId,
    action_type: action,
    note_text: note || null,
  });
  if (error) throw error;
  return data;
}

export async function markPostReunitedFull(post) {
  await supabase.from('missing_pet_posts').update({ status: 'reunited' }).eq('id', post.id);
  if (post.missing_report_id) {
    await supabase.from('missing_pet_reports').update({ status: 'reunited' }).eq('id', post.missing_report_id);
  }
  if (post.lost_report_id) {
    await supabase.from('lost_reports').update({ status: 'reunited' }).eq('id', post.lost_report_id);
  }
  if (post.pet_id) {
    await supabase.from('pets').update({ status: 'found_reunited' }).eq('id', post.pet_id);
  }
  await supabase.from('recovery_records').insert({
    pet_id: post.pet_id || null,
    missing_report_id: post.missing_report_id || null,
    lost_report_id: post.lost_report_id || null,
    owner_id: post.owner_id,
    recovery_method: 'direct_owner',
    notes: 'Owner confirmed pet reunited',
  });
}

// ============ PRIVACY & DATA RIGHTS ============
export async function listOwnerCameraMatches(ownerId) {
  const { data: owned } = await supabase.from('pets').select('id').eq('owner_id', ownerId);
  const petIds = (owned || []).map((p) => p.id);
  if (!petIds.length) return [];
  const { data, error } = await supabase
    .from('ai_matches')
    .select('*, pet:pets(name,photo_url,species,breed,license_no), found_pet_report:found_pet_reports(id,report_code,photo_urls,found_location,city,found_at,status,species,breed_guess,description,finder_id)')
    .in('pet_id', petIds)
    .eq('match_source', 'camera_capture')
    .order('created_at', { ascending: false });
  if (error) throw error;
  const { data: notifs } = await supabase
    .from('notifications')
    .select('id,read,delivery_status,link,created_at')
    .eq('user_id', ownerId)
    .eq('type', 'camera_found_match');
  const notifByReport = new Map();
  for (const n of notifs || []) {
    const reportId = n.link?.split('report=')[1];
    if (reportId && (!notifByReport.has(reportId) || n.created_at > notifByReport.get(reportId).created_at)) {
      notifByReport.set(reportId, n);
    }
  }
  return (data || []).map((m) => ({
    ...m,
    notification: m.found_pet_report ? notifByReport.get(m.found_pet_report.id) || null : null,
  }));
}

export async function sendMessageToUser({ fromUser, toUser, kind, reportId, body }) {
  if (!toUser) throw new Error('The finder has not shared a contact channel yet.');
  const { data, error } = await supabase.from('messages').insert({
    from_user: fromUser,
    to_user: toUser,
    kind: kind || 'found',
    report_id: reportId || null,
    body,
  }).select().single();
  if (error) throw error;
  return data;
}

export async function markNotificationReadAction(id) {
  const { data, error } = await supabase.rpc('mark_notification_read', { nid: id });
  if (error) throw error;
  return data;
}

export async function exportUserPersonalData(userId, email) {
  const [prof, priv, pets, lost, found, fp] = await Promise.all([
    supabase.from('profiles').select('id,full_name,phone,city,location,alert_radius_km,account_roles,created_at').eq('id', userId).maybeSingle(),
    supabase.from('privacy_settings').select('*').eq('user_id', userId).maybeSingle(),
    supabase.from('pets').select('id,name,species,breed,color,weight,age,gender,marks,license_no,registered_location,status,created_at').eq('owner_id', userId),
    supabase.from('lost_reports').select('id,report_code,pet_name,species,breed,status,city,locality,created_at').eq('owner_id', userId),
    supabase.from('found_reports').select('id,report_code,species,breed,status,city,locality,created_at').eq('owner_id', userId),
    supabase.from('found_pet_reports').select('id,report_code,species,found_location,city,status,created_at').eq('finder_id', userId),
  ]);
  return {
    exported_at: new Date().toISOString(),
    account: { id: userId, email },
    profile: prof.data || null,
    privacy_settings: priv.data || null,
    pets: pets.data || [],
    lost_reports: lost.data || [],
    found_reports: found.data || [],
    found_pet_reports: fp.data || [],
  };
}
