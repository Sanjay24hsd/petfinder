import { supabase } from './supabase';

const AI_URL = (import.meta.env.VITE_AI_URL || '').replace(/\/$/, '');

export const SAFE_ACCOUNT_COLS =
  'id,platform,account_name,account_id,page_id,public_profile_url,token_hint,token_expiry,connection_status,is_default,preferences,last_checked_at,last_error,created_at,updated_at';

export async function invokeSocialEdge(payload) {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) throw new Error('Admin sign-in required.');

  const url = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/social-campaign`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      apikey: import.meta.env.VITE_SUPABASE_ANON_KEY,
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  }).catch(() => null);

  if (!res) {
    throw new Error(
      'Could not reach the social-campaign Edge Function. Deploy backend/supabase/functions/social-campaign to Supabase first.'
    );
  }
  const j = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(j.error || `Social API endpoint failed (HTTP ${res.status}). Ensure social-campaign Edge Function is deployed.`);
  }
  return j;
}

export async function listSocialDashboardData() {
  const [campaignsRes, postsRes, analyticsRes, historyRes, accountsRes, settingsRes, reportsRes, orgsRes, storiesRes] =
    await Promise.all([
      supabase
        .from('pet_campaigns')
        .select('*, lost_report:lost_reports(id,report_code,pet_name,species,breed,color,age,gender,marks,city,locality,landmark,last_seen,photos,description,allow_social_promotion,share_contact_in_campaigns,status), reunion_story:reunion_stories(id,pet_name,species,story,photo,city,reunited_on,status,allow_social_promotion,feedback_rating,instagram_post_id,instagram_published_url)')
        .order('created_at', { ascending: false }),
      supabase.from('campaign_posts').select('*').order('created_at', { ascending: false }),
      supabase.from('campaign_analytics').select('*'),
      supabase.from('campaign_history').select('*').order('created_at', { ascending: false }).limit(120),
      supabase.from('social_media_accounts').select(SAFE_ACCOUNT_COLS).order('created_at', { ascending: false }),
      supabase.from('social_media_settings').select('*').eq('id', true).maybeSingle(),
      supabase
        .from('lost_reports')
        .select('id,report_code,pet_id,pet_name,species,breed,color,age,gender,marks,city,locality,landmark,last_seen,photos,description,allow_social_promotion,share_contact_in_campaigns,status,created_at')
        .in('status', ['approved', 'reunited'])
        .order('created_at', { ascending: false })
        .limit(100),
      supabase.from('rescue_orgs').select('id,name,org_type,city,phone,email,website,status').eq('status', 'verified').limit(30),
      supabase.from('reunion_stories').select('*').order('created_at', { ascending: false }).limit(100),
    ]);

  const anyErr = campaignsRes.error || postsRes.error || analyticsRes.error || accountsRes.error;
  if (anyErr) throw anyErr;

  return {
    campaigns: campaignsRes.data || [],
    posts: postsRes.data || [],
    analytics: analyticsRes.data || [],
    history: historyRes.data || [],
    accounts: accountsRes.data || [],
    settings: settingsRes.data || {
      app_name: 'PetFinder',
      brand_tagline: 'Every Paw Deserves to Find Its Way Home',
      website_url: window.location.origin,
      android_app_url: '',
      ios_app_url: '',
      default_cta: 'Help Find This Missing Pet – Report a Sighting on PetFinder',
      auto_generate_draft: true,
      require_admin_approval: true,
      allow_owner_one_click_instagram: true,
      auto_post_success_stories_to_instagram: false,
      success_story_cta: 'Reuniting Pets with Families – Join PetFinder',
      require_paid_ad_approval: true,
      research_profiles: [
        { url: 'https://www.instagram.com/petnovasprp', label: 'Official PetNova Instagram (@petnovasprp)' },
      ],
    },
    lostReports: reportsRes.data || [],
    rescueOrgs: orgsRes.data || [],
    reunionStories: storiesRes.data || [],
  };
}

export async function getCampaignReportContext(lostReportId) {
  const { data, error } = await supabase.rpc('admin_get_campaign_report_context', { lid: lostReportId });
  if (error) throw error;
  return data;
}

export async function getStoryCampaignContext(storyId) {
  const { data, error } = await supabase.rpc('admin_get_story_campaign_context', { sid: storyId });
  if (error) throw error;
  return data;
}

/** Admin: approve a verified reunion story and publish its prepared campaign to @petnovasprp. */
export async function adminApproveAndPostStory(storyId) {
  const { error } = await supabase.from('reunion_stories').update({ status: 'approved' }).eq('id', storyId);
  if (error) throw error;
  return invokeSocialEdge({ action: 'promote_success_story', reunion_story_id: storyId, trigger: 'admin_approval' });
}

export async function generateSocialCampaignAI({ report, trackingUrl, settings, consentedContact, rescueOrgs = [] }) {
  const safePayload = {
    report_code: report.report_code,
    pet_name: report.pet_name || `Missing ${report.species}`,
    species: report.species,
    breed: report.breed || '',
    color: report.color || '',
    age: report.age || '',
    gender: report.gender || '',
    marks: report.marks || '',
    locality: report.locality || '',
    city: report.city || 'Bengaluru',
    last_seen: report.last_seen || '',
    description: report.description || '',
    tracking_url: trackingUrl,
    app_name: settings?.app_name || 'PetFinder',
    website_url: settings?.website_url || window.location.origin,
    android_app_url: settings?.android_app_url || '',
    ios_app_url: settings?.ios_app_url || '',
    cta: settings?.default_cta || 'Help Find This Missing Pet – Report a Sighting on PetFinder',
    consented_contact: consentedContact || '',
    rescue_orgs: rescueOrgs.slice(0, 5).map((o) => ({ name: o.name, city: o.city, type: o.org_type })),
  };

  if (AI_URL) {
    try {
      const { data } = await supabase.auth.getSession();
      const fd = new FormData();
      fd.append('payload', JSON.stringify(safePayload));
      const res = await fetch(`${AI_URL}/ai/generate-social-campaign`, {
        method: 'POST',
        body: fd,
        headers: data.session ? { Authorization: `Bearer ${data.session.access_token}` } : {},
      });
      if (res.ok) return await res.json();
    } catch {
      // Fall back cleanly to grounded template below
    }
  }

  // Verified local generator: strictly uses ONLY report fields (zero invented details)
  const petName = safePayload.pet_name;
  const sp = safePayload.species;
  const details = [sp, safePayload.breed, safePayload.color, safePayload.age, safePayload.gender].filter(Boolean).join(' · ');
  const loc = [safePayload.locality, safePayload.city].filter(Boolean).join(', ');
  const citySlug = String(safePayload.city || 'Local').replace(/[^a-zA-Z0-9]/g, '');
  const spSlug = String(sp || 'Pet').replace(/[^a-zA-Z0-9]/g, '');
  const nmSlug = String(petName || 'Pet').replace(/[^a-zA-Z0-9]/g, '');

  const tags = [
    `#Missing${spSlug}`,
    `#Find${nmSlug}`,
    `#${citySlug}Pets`,
    `#${citySlug}AnimalRescue`,
    '#LostPetAlert',
    '#PetFinder',
    '#PetNova',
  ];
  const hashtags = [...new Set(tags)].join(' ');
  const contactLine = consentedContact
    ? `Owner-approved contact: ${consentedContact}`
    : 'Share any sighting privately through the PetFinder report link (personal phone numbers stay protected).';
  const appLinks = [
    safePayload.android_app_url ? `Android: ${safePayload.android_app_url}` : '',
    safePayload.ios_app_url ? `iOS: ${safePayload.ios_app_url}` : '',
  ].filter(Boolean).join(' | ');

  const matchingOrgs = rescueOrgs.filter((o) => !safePayload.city || String(o.city || '').toLowerCase() === String(safePayload.city).toLowerCase());

  return {
    gemini_configured: false,
    ai_provider: 'verified_local_template',
    warning: AI_URL
      ? 'Python AI service unreachable or GEMINI_API_KEY unset; generated verified grounded campaign copy.'
      : 'VITE_AI_URL not configured; generated verified campaign copy strictly from report data.',
    instagram_caption: [
      `MISSING ${sp.toUpperCase()}: ${petName} (Report ${safePayload.report_code})`,
      details,
      `Last seen: ${loc}`,
      safePayload.marks ? `Distinctive marks: ${safePayload.marks}` : null,
      safePayload.description || null,
      contactLine,
      `${safePayload.cta}: ${trackingUrl}`,
      appLinks || null,
      hashtags,
    ].filter(Boolean).join('\n\n'),
    facebook_caption: [
      `URGENT MISSING PET ALERT – ${petName} (${details})`,
      `Last seen near ${loc}. Report ID: ${safePayload.report_code}.`,
      safePayload.description || null,
      contactLine,
      `${safePayload.cta}: ${trackingUrl}`,
      appLinks ? `Get ${safePayload.app_name}: ${appLinks}` : null,
      hashtags,
    ].filter(Boolean).join('\n\n'),
    x_caption: `MISSING ${sp}: ${petName} near ${loc}. ${safePayload.cta} ${trackingUrl} #Missing${spSlug} #${citySlug}Pets`.slice(0, 275),
    telegram_message: `🐾 MISSING ${sp.toUpperCase()}: ${petName}\n🔎 ${details}\n📍 Last seen: ${loc}\n${contactLine}\n🔗 ${trackingUrl}\n${hashtags}`,
    whatsapp_message: `🐾 *MISSING ${sp.toUpperCase()}: ${petName}* (${safePayload.report_code})\nDetails: ${details}\nLast seen: ${loc}\n${safePayload.description ? `${safePayload.description}\n` : ''}${safePayload.cta}: ${trackingUrl}`,
    promotional_message: `Help reunite ${petName} in ${loc}. Share this verified ${safePayload.app_name} rescue alert with neighbors nearby.`,
    location_awareness_message: `Community notice for ${loc}: please check porches, basements, yards, and nearby street corners for ${petName}.`,
    app_promo_message: `${safePayload.cta} · Powered by ${safePayload.app_name}${appLinks ? ` (${appLinks})` : ''}`,
    hashtags,
    ai_intelligence: {
      poster_headline: `MISSING ${sp.toUpperCase()}: ${petName}`,
      suggested_hashtags: [...new Set(tags)],
      recommended_posting_times: [
        '08:30 AM – Morning neighbourhood walk & commute window',
        '01:15 PM – Midday community feed check',
        '07:30 PM – Peak evening local engagement window',
      ],
      suggested_communities: [
        ...matchingOrgs.map((o) => `${o.name} (${o.org_type}, ${o.city})`),
        `${safePayload.city} Lost & Found Pets Community`,
        `${loc} Neighbourhood & Apartment Groups`,
      ],
      outreach_message: `Hello! Could you help share verified Missing Pet Alert ${safePayload.report_code} for ${petName} (${details}) last seen near ${loc}? Authorized report & sighting link: ${trackingUrl}`,
    },
  };
}

/**
 * Success-story mode. Uses ONLY verified reunion_story fields.
 * The user's feedback text is quoted verbatim — never paraphrased, invented or completed.
 */
export async function generateSuccessStoryCampaignAI({ story, trackingUrl, settings = null }) {
  const safePayload = {
    mode: 'success_story',
    campaign_type: 'success_story',
    pet_name: story.pet_name || 'Reunited Pet',
    species: story.species || 'Pet',
    city: story.city || 'our community',
    story: story.story || '',
    feedback_rating: story.feedback_rating || null,
    reunited_on: story.reunited_on || '',
    tracking_url: trackingUrl,
    app_name: settings?.app_name || 'PetFinder',
    website_url: settings?.website_url || window.location.origin,
    cta: settings?.success_story_cta || 'Reuniting Pets with Families – Join PetFinder',
  };

  if (AI_URL) {
    try {
      const { data } = await supabase.auth.getSession();
      const fd = new FormData();
      fd.append('payload', JSON.stringify(safePayload));
      fd.append('mode', 'success_story');
      const res = await fetch(`${AI_URL}/ai/generate-social-campaign`, {
        method: 'POST',
        body: fd,
        headers: data.session ? { Authorization: `Bearer ${data.session.access_token}` } : {},
      });
      if (res.ok) return await res.json();
    } catch {
      // Fall back to the verified local template below.
    }
  }

  const petName = String(safePayload.pet_name);
  const species = String(safePayload.species);
  const city = String(safePayload.city);
  const citySlug = city.replace(/[^a-zA-Z0-9]/g, '') || 'Community';
  const speciesSlug = species.replace(/[^a-zA-Z0-9]/g, '') || 'Pet';
  const quote = String(safePayload.story).trim();
  const cta = String(safePayload.cta);
  const tags = ['#PetReunited', '#SuccessStory', '#PetNova', '#PetFinder', `#${citySlug}Pets`, `#${speciesSlug}Lovers`];
  const hashtags = [...new Set(tags)].join(' ');
  const ratingLine = safePayload.feedback_rating ? `Community feedback: ${safePayload.feedback_rating}/5.` : '';

  const caption = [
    `REUNITED / SUCCESS STORY: ${petName} is home!`,
    `${petName} · ${species} · ${city}`,
    quote ? `“${quote}”` : null,
    ratingLine || null,
    'Thank you to every neighbour, rescuer and community member who shared, searched and never gave up.',
    `${cta}: ${trackingUrl}`,
    hashtags,
  ].filter(Boolean).join('\n\n');

  return {
    gemini_configured: false,
    ai_provider: 'verified_local_template',
    warning: AI_URL
      ? 'Python AI service unreachable; generated verified success-story copy from the approved story.'
      : 'VITE_AI_URL not configured; generated verified success-story copy from the approved story.',
    campaign_type: 'success_story',
    story_excerpt: quote,
    instagram_caption: caption,
    facebook_caption: caption,
    x_caption: `REUNITED! ${petName} (${species}) is home in ${city}. ${cta} ${trackingUrl} #PetReunited #SuccessStory #PetNova`.slice(0, 275),
    telegram_message: `REUNITED: ${petName} is home!\n${quote}\n${cta}: ${trackingUrl}\n${hashtags}`,
    whatsapp_message: `*REUNITED: ${petName} is home!*\n${quote}\n${cta}: ${trackingUrl}`,
    promotional_message: `${petName}'s reunion happened with help from the ${city} community. ${cta}.`,
    location_awareness_message: `Every share in ${city} helps another lost pet find its way home.`,
    app_promo_message: `${cta} · Follow @petnovasprp for more reunions.`,
    hashtags,
    ai_intelligence: {
      poster_headline: `HAPPY REUNION · ${petName.toUpperCase()} IS HOME`,
      poster_theme: 'success_story',
      suggested_hashtags: tags,
      recommended_posting_times: ['09:00 AM local (good-news morning feed)', '06:30 PM local (peak community engagement)'],
      suggested_communities: [`${city} Pet Lovers & Reunion Stories`, `${city} Lost & Found Pets Community`, 'PetNova Community Feed'],
      outreach_message: `Great news: ${petName} is home in ${city}. Thank you for helping share this verified reunion story. ${trackingUrl}`,
    },
  };
}

export async function createCampaignRecord({
  report,
  trackingSlug,
  posterUrl,
  posterVariants,
  qrTargetUrl,
  copy,
  selectedPlatforms,
  includeOwnerContact,
  adminId,
  requireApproval = true,
}) {
  const initialStatus = requireApproval ? 'pending_approval' : 'approved';
  const approvalStatus = requireApproval ? 'pending' : 'approved';

  const { data: camp, error } = await supabase
    .from('pet_campaigns')
    .insert({
      lost_pet_report_id: report.id,
      pet_id: report.pet_id || null,
      poster_url: posterUrl,
      poster_variants: posterVariants || {},
      qr_target_url: qrTargetUrl,
      tracking_slug: trackingSlug,
      instagram_caption: copy.instagram_caption,
      facebook_caption: copy.facebook_caption,
      whatsapp_message: copy.whatsapp_message,
      x_caption: copy.x_caption,
      telegram_message: copy.telegram_message,
      promotional_message: copy.promotional_message,
      location_awareness_message: copy.location_awareness_message,
      app_promo_message: copy.app_promo_message,
      hashtags: copy.hashtags,
      selected_platforms: selectedPlatforms,
      ai_provider: copy.ai_provider || 'verified_local_template',
      ai_intelligence: copy.ai_intelligence || {},
      include_owner_contact: Boolean(includeOwnerContact),
      campaign_status: initialStatus,
      approval_status: approvalStatus,
      approved_by: requireApproval ? null : adminId,
      approved_at: requireApproval ? null : new Date().toISOString(),
      created_by: adminId,
    })
    .select()
    .single();
  if (error) throw error;

  const captionByPlatform = {
    instagram: copy.instagram_caption,
    facebook: copy.facebook_caption,
    whatsapp: copy.whatsapp_message,
    x: copy.x_caption,
    telegram: copy.telegram_message,
  };
  const posterByPlatform = {
    instagram: posterVariants?.instagram_square || posterUrl,
    facebook: posterVariants?.facebook_landscape || posterUrl,
    x: posterVariants?.x_card || posterUrl,
    telegram: posterVariants?.instagram_square || posterUrl,
    whatsapp: posterVariants?.story_vertical || posterUrl,
  };

  if (selectedPlatforms.length) {
    const postRows = selectedPlatforms.map((platform) => ({
      campaign_id: camp.id,
      platform,
      caption_used: captionByPlatform[platform] || copy.instagram_caption,
      poster_url_used: posterByPlatform[platform] || posterUrl,
      publishing_status: requireApproval ? 'draft' : 'approved',
    }));
    await supabase.from('campaign_posts').insert(postRows);
  }

  await supabase.from('campaign_history').insert({
    campaign_id: camp.id,
    actor_id: adminId,
    action: 'generated',
    details: `Generated campaign ${camp.campaign_code} for ${report.report_code} (${selectedPlatforms.join(', ')})`,
  });
  await supabase.from('audit_logs').insert({
    actor_id: adminId,
    action: 'campaign_created',
    resource_type: 'pet_campaigns',
    resource_id: camp.id,
    details: { report_code: report.report_code, platforms: selectedPlatforms },
  });

  return camp;
}

export async function updateCampaignCopyAndPlatforms({ campaignId, patch, adminId }) {
  const { data, error } = await supabase
    .from('pet_campaigns')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', campaignId)
    .select()
    .single();
  if (error) throw error;

  const captionByPlatform = {
    instagram: data.instagram_caption,
    facebook: data.facebook_caption,
    whatsapp: data.whatsapp_message,
    x: data.x_caption,
    telegram: data.telegram_message,
  };
  for (const plat of data.selected_platforms || []) {
    await supabase.from('campaign_posts').upsert(
      {
        campaign_id: data.id,
        platform: plat,
        caption_used: captionByPlatform[plat] || data.instagram_caption,
        poster_url_used: data.poster_variants?.[plat === 'facebook' ? 'facebook_landscape' : plat === 'x' ? 'x_card' : 'instagram_square'] || data.poster_url,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'campaign_id,platform' }
    );
  }

  await supabase.from('campaign_history').insert({
    campaign_id: campaignId,
    actor_id: adminId,
    action: 'edited',
    details: 'Updated campaign copy / selected platforms',
  });
  return data;
}

export async function approveCampaignAction(campaignId, adminId) {
  const now = new Date().toISOString();
  const { error } = await supabase
    .from('pet_campaigns')
    .update({ approval_status: 'approved', campaign_status: 'approved', approved_by: adminId, approved_at: now, updated_at: now })
    .eq('id', campaignId);
  if (error) throw error;
  await supabase
    .from('campaign_posts')
    .update({ publishing_status: 'approved', updated_at: now })
    .eq('campaign_id', campaignId)
    .in('publishing_status', ['draft']);
  await supabase.from('campaign_history').insert({ campaign_id: campaignId, actor_id: adminId, action: 'approved', details: 'Campaign approved for publishing' });
  await supabase.from('audit_logs').insert({ actor_id: adminId, action: 'campaign_approved', resource_type: 'pet_campaigns', resource_id: campaignId });
}

export async function rejectCampaignAction(campaignId, adminId, reason) {
  const now = new Date().toISOString();
  const { error } = await supabase
    .from('pet_campaigns')
    .update({ approval_status: 'rejected', campaign_status: 'paused', updated_at: now })
    .eq('id', campaignId);
  if (error) throw error;
  await supabase.from('campaign_history').insert({ campaign_id: campaignId, actor_id: adminId, action: 'rejected', details: reason || 'Returned for edits' });
}

export async function deleteDraftCampaignAction(campaignId, adminId) {
  const { error } = await supabase.from('pet_campaigns').delete().eq('id', campaignId);
  if (error) throw error;
  await supabase.from('audit_logs').insert({ actor_id: adminId, action: 'campaign_deleted', resource_type: 'pet_campaigns', resource_id: campaignId });
}

export async function scheduleCampaignAction(campaignId, scheduledIso, adminId) {
  const now = new Date().toISOString();
  const { error } = await supabase
    .from('pet_campaigns')
    .update({ campaign_status: 'scheduled', scheduled_for: scheduledIso, updated_at: now })
    .eq('id', campaignId)
    .eq('approval_status', 'approved');
  if (error) throw error;
  await supabase
    .from('campaign_posts')
    .update({ publishing_status: 'scheduled', scheduled_for: scheduledIso, updated_at: now })
    .eq('campaign_id', campaignId)
    .in('publishing_status', ['draft', 'approved', 'paused', 'failed']);
  await supabase.from('campaign_history').insert({ campaign_id: campaignId, actor_id: adminId, action: 'scheduled', details: `Scheduled for ${scheduledIso}` });
}

export async function pauseCampaignAction(campaignId, adminId) {
  const now = new Date().toISOString();
  await supabase.from('pet_campaigns').update({ campaign_status: 'paused', updated_at: now }).eq('id', campaignId);
  await supabase
    .from('campaign_posts')
    .update({ publishing_status: 'paused', updated_at: now })
    .eq('campaign_id', campaignId)
    .in('publishing_status', ['scheduled', 'approved']);
  await supabase.from('campaign_history').insert({ campaign_id: campaignId, actor_id: adminId, action: 'paused', details: 'Future scheduled posts paused' });
}

export async function savePaidAdApproval(campaignId, plan, adminId) {
  const next = {
    ...plan,
    status: 'approved',
    approved_by: adminId,
    approved_at: new Date().toISOString(),
  };
  const { error } = await supabase
    .from('pet_campaigns')
    .update({ paid_ad_plan: next, updated_at: new Date().toISOString() })
    .eq('id', campaignId);
  if (error) throw error;
  await supabase.from('campaign_history').insert({
    campaign_id: campaignId,
    actor_id: adminId,
    action: 'paid_ad_approved',
    details: `Approved Meta Ads plan (₹${plan.daily_budget_inr}/day × ${plan.duration_days} days)`,
  });
  return next;
}

export async function saveSocialSettings(patch) {
  const { error } = await supabase
    .from('social_media_settings')
    .upsert({ id: true, ...patch, updated_at: new Date().toISOString() }, { onConflict: 'id' });
  if (error) throw error;
}

/**
 * 1-Click AI Rescue Post to @petnovasprp:
 * 1) Generates grounded AI captions + hashtags from the verified lost report
 * 2) Renders & uploads the 1080x1080 Instagram poster from the actual pet photo + tracking QR
 * 3) Calls social-campaign Edge Function to publish via official @petnovasprp Meta Graph API
 *    (or honestly returns a queued/manual-ready kit if Meta API credentials aren't configured yet).
 */
export async function oneClickPostToInstagram({ report, userId, settings = null, onProgress = null }) {
  if (!report?.id) throw new Error('Lost report is required.');
  if (report.allow_social_promotion === false) {
    throw new Error('Social promotion is turned off for this lost report.');
  }
  onProgress?.('Preparing AI caption & hashtags from verified report…');

  let activeSettings = settings;
  if (!activeSettings) {
    const { data } = await supabase.from('social_media_settings').select('*').eq('id', true).maybeSingle();
    activeSettings = data || {
      app_name: 'PetFinder',
      brand_tagline: 'Every Paw Deserves to Find Its Way Home',
      website_url: window.location.origin,
      default_cta: 'Help Find This Missing Pet – Report a Sighting on PetFinder',
    };
  }

  const slug = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  const trackingUrl = `${window.location.origin}/c/${slug}`;

  const copy = await generateSocialCampaignAI({
    report,
    trackingUrl,
    settings: activeSettings,
    consentedContact: '',
  });

  onProgress?.('Rendering 1080×1080 verified rescue poster…');
  const { renderPosterBlob } = await import('./posterGenerator');
  const blob = await renderPosterBlob({
    sizeKey: 'instagram_square',
    report,
    theme: 'lost_alert',
    headline: copy.ai_intelligence?.poster_headline,
    trackingUrl,
    cta: activeSettings.default_cta || 'Help Find This Missing Pet – Report a Sighting on PetFinder',
    appName: activeSettings.app_name || 'PetFinder',
    brandTagline: activeSettings.brand_tagline || 'Every Paw Deserves to Find Its Way Home',
  });
  if (!blob) throw new Error('Could not generate Instagram rescue poster.');

  const path = `${userId}/campaigns/${report.id}-instagram-${crypto.randomUUID()}.png`;
  const { error: upErr } = await supabase.storage.from('pet-photos').upload(path, blob, { contentType: 'image/png' });
  if (upErr) throw upErr;
  const posterUrl = supabase.storage.from('pet-photos').getPublicUrl(path).data.publicUrl;

  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) throw new Error('Verified sign-in required.');

  onProgress?.('Posting to @petnovasprp via the official Meta Instagram Graph API…');
  const edgeUrl = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/social-campaign`;
  const resp = await fetch(edgeUrl, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      apikey: import.meta.env.VITE_SUPABASE_ANON_KEY,
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      action: 'owner_promote_lost_report',
      lost_report_id: report.id,
      tracking_slug: slug,
      poster_url: posterUrl,
      poster_variants: { instagram_square: posterUrl },
      qr_target_url: trackingUrl,
      copy,
    }),
  }).catch(() => null);

  if (!resp) {
    return {
      ok: false,
      edge_missing: true,
      posterUrl,
      caption: copy.instagram_caption,
      trackingUrl,
      error: 'Generated your 1080×1080 rescue poster & caption, but the social-campaign Edge Function is not deployed yet. Copy the caption & poster below to post manually on @petnovasprp.',
    };
  }

  const j = await resp.json().catch(() => ({}));
  return {
    ok: Boolean(j.ok),
    queued: Boolean(j.queued),
    posterUrl,
    caption: copy.instagram_caption,
    trackingUrl,
    campaign: j.campaign || null,
    post: j.post || null,
    error: j.ok ? null : (j.error || `Instagram API returned HTTP ${resp.status}`),
  };
}

/**
 * Prepare / publish a verified Reunited / Success Story poster + caption on @petnovasprp.
 * Idempotent: the Edge Function reuses the existing campaign for the story and never double-publishes.
 */
export async function oneClickPromoteSuccessStory({ story, userId, settings = null, onProgress = null, trigger = 'one_click' }) {
  if (!story?.id) throw new Error('A verified reunion story is required.');
  if (story.allow_social_promotion === false) {
    throw new Error('Sharing this reunion story on @petnovasprp was not consented to.');
  }
  onProgress?.('Preparing a heartwarming AI caption from your verified story…');

  let activeSettings = settings;
  if (!activeSettings) {
    const { data } = await supabase.from('social_media_settings').select('*').eq('id', true).maybeSingle();
    activeSettings = data || {
      app_name: 'PetFinder',
      brand_tagline: 'Every Paw Deserves to Find Its Way Home',
      website_url: window.location.origin,
      success_story_cta: 'Reuniting Pets with Families – Join PetFinder',
    };
  }

  const slug = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  const trackingUrl = `${window.location.origin}/c/${slug}`;
  const copy = await generateSuccessStoryCampaignAI({ story, trackingUrl, settings: activeSettings });

  onProgress?.('Rendering 1080×1080 celebration poster from your verified photo…');
  const { renderPosterBlob } = await import('./posterGenerator');
  const blob = await renderPosterBlob({
    sizeKey: 'instagram_square',
    theme: 'success_story',
    story,
    feedbackQuote: story.story,
    headline: copy.ai_intelligence?.poster_headline,
    trackingUrl,
    cta: activeSettings.success_story_cta || 'Reuniting Pets with Families – Join PetFinder',
    appName: activeSettings.app_name || 'PetFinder',
    brandTagline: activeSettings.brand_tagline || 'Every Paw Deserves to Find Its Way Home',
  });
  if (!blob) throw new Error('Could not generate the success-story poster.');

  const posterPath = `${userId}/campaigns/${story.id}-success-${crypto.randomUUID()}.png`;
  const { error: upErr } = await supabase.storage.from('pet-photos').upload(posterPath, blob, { contentType: 'image/png' });
  if (upErr) throw upErr;
  const posterUrl = supabase.storage.from('pet-photos').getPublicUrl(posterPath).data.publicUrl;

  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) throw new Error('Verified sign-in required.');

  onProgress?.('Posting to @petnovasprp via the official Meta Instagram Graph API…');
  const resp = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/social-campaign`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      apikey: import.meta.env.VITE_SUPABASE_ANON_KEY,
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      action: 'promote_success_story',
      trigger,
      reunion_story_id: story.id,
      tracking_slug: slug,
      poster_url: posterUrl,
      poster_variants: { instagram_square: posterUrl },
      qr_target_url: trackingUrl,
      copy,
    }),
  }).catch(() => null);

  if (!resp) {
    return {
      ok: false,
      edge_missing: true,
      manual_ready: true,
      posterUrl,
      caption: copy.instagram_caption,
      trackingUrl,
      error: 'Your celebration poster & caption are ready, but the social-campaign Edge Function is not deployed yet. Copy them below and post manually on @petnovasprp.',
    };
  }

  const j = await resp.json().catch(() => ({}));
  return {
    ok: Boolean(j.ok),
    queued: Boolean(j.queued),
    already_published: Boolean(j.already_published),
    posterUrl: j.poster_url || posterUrl,
    caption: j.caption || copy.instagram_caption,
    trackingUrl,
    campaign: j.campaign || null,
    post: j.post || null,
    error: j.ok ? null : (j.error || `Instagram API returned HTTP ${resp.status}`),
  };
}
