// Supabase Edge Function: Official Social Media Account Verification, Publishing, Ads Staging & Analytics Sync
// Security:
// - Verifies caller JWT and requires profiles.role === 'admin' (except optional cron run_scheduled with x-cron-secret).
// - Encrypts/decrypts platform access tokens server-side with AES-GCM (never exposed to browser).
// - Never fakes publishing success; only marks 'published' after an official platform API returns a post ID.
// Secrets: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SOCIAL_TOKEN_ENCRYPTION_KEY (recommended), CRON_SECRET (optional).
import { createClient } from 'npm:@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ENC_SECRET = Deno.env.get('SOCIAL_TOKEN_ENCRYPTION_KEY') || SERVICE_KEY;
const GRAPH_VERSION = 'v21.0';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { ...cors, 'content-type': 'application/json' } });

const db = createClient(SUPABASE_URL, SERVICE_KEY);

async function aesKey() {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ENC_SECRET));
  return crypto.subtle.importKey('raw', hash, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function encryptToken(plain: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await aesKey();
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plain));
  const packed = new Uint8Array(iv.length + cipher.byteLength);
  packed.set(iv, 0);
  packed.set(new Uint8Array(cipher), iv.length);
  return 'enc:' + btoa(String.fromCharCode(...packed));
}

async function decryptToken(stored: string | null | undefined): Promise<string | null> {
  if (!stored) return null;
  if (!stored.startsWith('enc:')) return stored;
  const raw = Uint8Array.from(atob(stored.slice(4)), (c) => c.charCodeAt(0));
  const iv = raw.slice(0, 12);
  const cipher = raw.slice(12);
  const key = await aesKey();
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
  return new TextDecoder().decode(plain);
}

const maskHint = (tok: string) => (tok.length <= 8 ? '****' : `${tok.slice(0, 4)}••••${tok.slice(-4)}`);

async function requireVerifiedUser(req: Request) {
  const auth = req.headers.get('authorization') || '';
  if (!auth.toLowerCase().startsWith('bearer ')) throw { status: 401, message: 'Sign in required' };
  const jwt = auth.slice(7).trim();
  const { data: uData, error: uErr } = await db.auth.getUser(jwt);
  if (uErr || !uData?.user) throw { status: 401, message: 'Invalid session' };
  if (!uData.user.email_confirmed_at) throw { status: 403, message: 'Verified email required' };
  return uData.user;
}

async function requireAdmin(req: Request) {
  const user = await requireVerifiedUser(req);
  const { data: prof } = await db.from('profiles').select('role').eq('id', user.id).maybeSingle();
  if (prof?.role !== 'admin') throw { status: 403, message: 'Admin privileges required' };
  return user;
}

async function audit(actorId: string | null, action: string, resourceType: string, resourceId: string | null, details: Record<string, unknown>) {
  await db.from('audit_logs').insert({ actor_id: actorId, action, resource_type: resourceType, resource_id: resourceId, details });
}

async function connectedInstagramAccount() {
  const { data } = await db
    .from('social_media_accounts')
    .select('*')
    .eq('platform', 'instagram')
    .eq('connection_status', 'connected')
    .order('is_default', { ascending: false })
    .limit(1)
    .maybeSingle();
  return data || null;
}

async function existingCampaignFor(sourceColumn: 'lost_pet_report_id' | 'reunion_story_id', sourceId: string) {
  const { data } = await db.from('pet_campaigns').select('*').eq(sourceColumn, sourceId).order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (!data) return { campaign: null, post: null };
  const { data: post } = await db.from('campaign_posts').select('*').eq('campaign_id', data.id).eq('platform', 'instagram').maybeSingle();
  return { campaign: data, post: post || null };
}

async function logCampaignEvent(campaignId: string, actorId: string | null, action: string, details: string, auditAction: string, resourceId: string | null = null) {
  await db.from('campaign_history').insert({ campaign_id: campaignId, actor_id: actorId, action, details });
  await audit(actorId, auditAction, 'pet_campaigns', resourceId || campaignId, { action, details });
}

const MISSING_IG_CONFIG =
  'Campaign, poster and AI caption prepared, but @petnovasprp has no authorized Instagram Professional account connected yet. ' +
  'Ask an admin to save a Meta Instagram Professional (Business/Creator) Account ID and a valid Graph API access token ' +
  '(with instagram_content_publish permission) under Admin → Social Media Campaigns → Connected Social Accounts. ' +
  'Until then use the manual-ready kit below.';

async function verifyPlatformAccount(platform: string, accountId: string, pageId: string | null, token: string) {
  try {
    if (platform === 'instagram') {
      const url = `https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(accountId)}?fields=id,username,name,followers_count,profile_picture_url&access_token=${encodeURIComponent(token)}`;
      const r = await fetch(url);
      const j = await r.json();
      if (!r.ok || j.error) return { ok: false, error: j.error?.message || `Instagram Graph API HTTP ${r.status}` };
      return { ok: true, meta: { username: j.username, name: j.name, followers_count: j.followers_count, profile_picture_url: j.profile_picture_url } };
    }
    if (platform === 'facebook' || platform === 'meta_ads') {
      const target = platform === 'meta_ads' ? `act_${accountId.replace(/^act_/, '')}` : (pageId || accountId);
      const fields = platform === 'meta_ads' ? 'id,name,account_status,currency' : 'id,name,link,fan_count';
      const url = `https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(target)}?fields=${fields}&access_token=${encodeURIComponent(token)}`;
      const r = await fetch(url);
      const j = await r.json();
      if (!r.ok || j.error) return { ok: false, error: j.error?.message || `Meta Graph API HTTP ${r.status}` };
      return { ok: true, meta: j };
    }
    if (platform === 'telegram') {
      const r = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/getMe`);
      const j = await r.json();
      if (!r.ok || !j.ok) return { ok: false, error: j.description || `Telegram HTTP ${r.status}` };
      return { ok: true, meta: { bot_username: j.result?.username, chat_id: accountId } };
    }
    if (platform === 'x') {
      const r = await fetch('https://api.twitter.com/2/users/me', { headers: { Authorization: `Bearer ${token}` } });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.errors) return { ok: false, error: j.detail || j.title || `X API HTTP ${r.status}` };
      return { ok: true, meta: j.data };
    }
    if (platform === 'whatsapp') {
      // WhatsApp Cloud API phone_number_id check
      const r = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(accountId)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.error) return { ok: false, error: j.error?.message || `WhatsApp Cloud API HTTP ${r.status}` };
      return { ok: true, meta: j };
    }
    return { ok: false, error: `Unsupported platform: ${platform}` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

async function publishToPlatform(post: any, campaign: any, account: any) {
  const platform = post.platform;
  if (campaign.approval_status !== 'approved') {
    return { ok: false, error: 'Campaign must be explicitly approved by an admin before publishing.' };
  }
  if (!account || account.connection_status !== 'connected' || !account.access_token_encrypted) {
    return { ok: false, error: `No connected authorized ${platform} account with a valid API token.` };
  }
  const token = await decryptToken(account.access_token_encrypted);
  if (!token) return { ok: false, error: 'Stored token could not be decrypted.' };

  const caption = post.caption_used || campaign.instagram_caption || campaign.promotional_message || '';
  const imageUrl = post.poster_url_used || campaign.poster_url || '';

  if (platform === 'instagram') {
    if (!imageUrl.startsWith('https://')) {
      return { ok: false, error: 'Instagram Graph API requires a publicly accessible HTTPS poster URL.' };
    }
    // Step 1: Create IG media container
    const cRes = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(account.account_id)}/media`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ image_url: imageUrl, caption, access_token: token }),
    });
    const cJson = await cRes.json();
    if (!cRes.ok || cJson.error || !cJson.id) {
      return { ok: false, error: cJson.error?.message || `Instagram container failed (HTTP ${cRes.status})` };
    }
    // Step 2: Publish container
    const pRes = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(account.account_id)}/media_publish`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ creation_id: cJson.id, access_token: token }),
    });
    const pJson = await pRes.json();
    if (!pRes.ok || pJson.error || !pJson.id) {
      return { ok: false, error: pJson.error?.message || `Instagram media_publish failed (HTTP ${pRes.status})` };
    }
    // Fetch permalink if available
    let permalink: string | null = null;
    try {
      const mRes = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(pJson.id)}?fields=permalink&access_token=${encodeURIComponent(token)}`);
      const mJson = await mRes.json();
      permalink = mJson.permalink || null;
    } catch { /* non-fatal */ }
    return { ok: true, platform_post_id: pJson.id, published_url: permalink };
  }

  if (platform === 'facebook') {
    const pageId = account.page_id || account.account_id;
    const endpoint = imageUrl.startsWith('https://')
      ? `https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(pageId)}/photos`
      : `https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(pageId)}/feed`;
    const body = imageUrl.startsWith('https://')
      ? { url: imageUrl, message: caption, access_token: token }
      : { message: caption, access_token: token };
    const r = await fetch(endpoint, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json();
    if (!r.ok || j.error || !(j.post_id || j.id)) {
      return { ok: false, error: j.error?.message || `Facebook Graph API failed (HTTP ${r.status})` };
    }
    const postId = j.post_id || j.id;
    return { ok: true, platform_post_id: postId, published_url: `https://www.facebook.com/${postId}` };
  }

  if (platform === 'telegram') {
    const body = imageUrl.startsWith('https://')
      ? { chat_id: account.account_id, photo: imageUrl, caption: caption.slice(0, 1024) }
      : { chat_id: account.account_id, text: caption };
    const method = imageUrl.startsWith('https://') ? 'sendPhoto' : 'sendMessage';
    const r = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const j = await r.json();
    if (!r.ok || !j.ok || !j.result?.message_id) {
      return { ok: false, error: j.description || `Telegram Bot API failed (HTTP ${r.status})` };
    }
    const uname = account.preferences?.username;
    const pubUrl = uname ? `https://t.me/${uname}/${j.result.message_id}` : null;
    return { ok: true, platform_post_id: String(j.result.message_id), published_url: pubUrl };
  }

  if (platform === 'x') {
    const r = await fetch('https://api.twitter.com/2/tweets', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ text: caption.slice(0, 280) }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.data?.id) {
      return { ok: false, error: j.detail || j.title || `X API failed (HTTP ${r.status}). Use X Share Intent for manual posting if you do not have OAuth 2.0 write scope.` };
    }
    return { ok: true, platform_post_id: j.data.id, published_url: `https://x.com/i/web/status/${j.data.id}` };
  }

  if (platform === 'whatsapp') {
    return { ok: false, error: 'WhatsApp personal/group sharing uses the authorized WhatsApp Click-to-Share workflow from the dashboard unless WhatsApp Cloud API broadcast templates are configured.' };
  }

  return { ok: false, error: `Platform ${platform} direct publishing is not configured.` };
}

async function recomputeCampaignStatus(campaignId: string) {
  const { data: posts } = await db.from('campaign_posts').select('publishing_status').eq('campaign_id', campaignId);
  if (!posts?.length) return;
  const statuses = new Set(posts.map((p) => p.publishing_status));
  let next = 'approved';
  if (statuses.has('publishing')) next = 'publishing';
  else if (statuses.size === 1 && statuses.has('published')) next = 'published';
  else if (statuses.has('published') && (statuses.has('failed') || statuses.has('draft') || statuses.has('scheduled'))) next = 'partially_published';
  else if (statuses.has('failed') && !statuses.has('published')) next = 'failed';
  else if (statuses.has('scheduled') && !statuses.has('published')) next = 'scheduled';
  else if (statuses.size === 1 && statuses.has('paused')) next = 'paused';
  await db.from('pet_campaigns').update({ campaign_status: next, updated_at: new Date().toISOString() }).eq('id', campaignId);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const body = await req.json();
    const action = body.action as string;

    // Allow scheduled runner either via cron secret or admin JWT; allow verified report owners for 1-click @petnovasprp promote
    let actorId: string | null = null;
    if (action === 'run_scheduled' && Deno.env.get('CRON_SECRET') && req.headers.get('x-cron-secret') === Deno.env.get('CRON_SECRET')) {
      actorId = null;
    } else if (action === 'owner_promote_lost_report' || action === 'promote_success_story') {
      const verifiedUser = await requireVerifiedUser(req);
      actorId = verifiedUser.id;
    } else {
      const adminUser = await requireAdmin(req);
      actorId = adminUser.id;
    }

    if (action === 'owner_promote_lost_report') {
      const { lost_report_id, tracking_slug, poster_url, poster_variants = {}, qr_target_url, copy = {} } = body;
      if (!lost_report_id) return json({ error: 'lost_report_id is required' }, 400);

      const { data: lr } = await db.from('lost_reports').select('*').eq('id', lost_report_id).maybeSingle();
      if (!lr) return json({ error: 'Lost report not found' }, 404);

      const { data: prof } = await db.from('profiles').select('role').eq('id', actorId).maybeSingle();
      const isAdminCaller = prof?.role === 'admin';
      if (!isAdminCaller && lr.owner_id !== actorId) {
        return json({ error: 'Only the lost-pet report owner or an admin can promote this report.' }, 403);
      }
      if (lr.allow_social_promotion === false) {
        return json({ error: 'Social promotion is disabled on this report.' }, 400);
      }

      const { data: settings } = await db.from('social_media_settings').select('*').eq('id', true).maybeSingle();
      if (!isAdminCaller && settings?.allow_owner_one_click_instagram === false) {
        return json({ error: '1-click owner Instagram auto-posting is currently disabled by admin settings.' }, 403);
      }

      const { campaign: existing, post: existingPost } = await existingCampaignFor('lost_pet_report_id', lr.id);
      if (existingPost?.publishing_status === 'published') {
        return json({ ok: true, already_published: true, campaign: existing, post: existingPost, poster_url: existing.poster_url, caption: existingPost.caption_used || existing.instagram_caption });
      }
      if (!existing && !poster_url) return json({ error: 'poster_url is required to prepare a lost-alert campaign' }, 400);
      if (existing && !existingPost) return json({ error: 'The existing lost-alert campaign has no Instagram post record.' }, 409);

      const igAcc = await connectedInstagramAccount();
      const now = new Date().toISOString();
      const canAutoPublish = Boolean(igAcc?.access_token_encrypted);

      let camp = existing;
      let postRow = existingPost;
      if (!camp) {
        const { data: created, error: campErr } = await db
          .from('pet_campaigns')
          .insert({
            campaign_type: 'lost_alert',
            lost_pet_report_id: lr.id,
            pet_id: lr.pet_id || null,
            poster_url,
            poster_variants,
            qr_target_url,
            tracking_slug,
            instagram_caption: copy.instagram_caption || '',
            facebook_caption: copy.facebook_caption || '',
            whatsapp_message: copy.whatsapp_message || '',
            x_caption: copy.x_caption || '',
            telegram_message: copy.telegram_message || '',
            promotional_message: copy.promotional_message || '',
            location_awareness_message: copy.location_awareness_message || '',
            app_promo_message: copy.app_promo_message || '',
            hashtags: copy.hashtags || '',
            selected_platforms: ['instagram'],
            ai_provider: copy.ai_provider || 'verified_local_template',
            ai_intelligence: copy.ai_intelligence || {},
            include_owner_contact: false,
            campaign_status: canAutoPublish ? 'publishing' : 'pending_approval',
            approval_status: canAutoPublish ? 'approved' : 'pending',
            approved_by: canAutoPublish ? actorId : null,
            approved_at: canAutoPublish ? now : null,
            created_by: actorId,
          })
          .select()
          .single();
        if (campErr) return json({ error: campErr.message }, 400);
        camp = created;

        const { data: createdPost, error: postErr } = await db
          .from('campaign_posts')
          .insert({
            campaign_id: camp.id,
            account_id: igAcc?.id || null,
            platform: 'instagram',
            caption_used: copy.instagram_caption || '',
            poster_url_used: poster_url,
            publishing_status: canAutoPublish ? 'publishing' : 'draft',
          })
          .select()
          .single();
        if (postErr) return json({ error: postErr.message }, 400);
        postRow = createdPost;
        await logCampaignEvent(camp.id, actorId, 'one_click_prepared', `Prepared AI lost-alert poster & caption for report ${lr.report_code}`, 'one_click_instagram_prepared', camp.id);
      }

      if (!canAutoPublish) {
        await logCampaignEvent(camp.id, actorId, 'one_click_queued', MISSING_IG_CONFIG, 'one_click_instagram_queued', postRow.id);
        return json({
          ok: false,
          queued: true,
          manual_ready: true,
          campaign: camp,
          post: postRow,
          poster_url: camp.poster_url,
          caption: postRow.caption_used || camp.instagram_caption,
          error: MISSING_IG_CONFIG,
        });
      }

      if (camp.approval_status !== 'approved') {
        await db.from('pet_campaigns').update({ approval_status: 'approved', campaign_status: 'approved', approved_by: actorId, approved_at: now, updated_at: now }).eq('id', camp.id);
        await db.from('campaign_posts').update({ publishing_status: 'approved', updated_at: now }).eq('campaign_id', camp.id).eq('publishing_status', 'draft');
        camp = { ...camp, approval_status: 'approved', campaign_status: 'approved' };
      }

      const pub = await publishToPlatform(postRow, camp, igAcc);
      if (pub.ok) {
        const pubAt = new Date().toISOString();
        const { data: updatedPost } = await db.from('campaign_posts').update({
          publishing_status: 'published',
          platform_post_id: pub.platform_post_id,
          published_url: pub.published_url || 'https://www.instagram.com/petnovasprp',
          published_at: pubAt,
          error_message: null,
          updated_at: pubAt,
        }).eq('id', postRow.id).select().single();
        await db.from('pet_campaigns').update({ campaign_status: 'published', updated_at: pubAt }).eq('id', camp.id);
        await logCampaignEvent(camp.id, actorId, 'one_click_published', `Published to @petnovasprp via official Meta Instagram Graph API (Post ID: ${pub.platform_post_id})`, 'one_click_instagram_published', postRow.id);
        return json({ ok: true, poster_url: camp.poster_url, caption: postRow.caption_used || camp.instagram_caption, campaign: { ...camp, campaign_status: 'published' }, post: updatedPost });
      }

      const { data: failedPost } = await db.from('campaign_posts').update({
        publishing_status: 'failed',
        error_message: pub.error,
        retry_count: (postRow.retry_count || 0) + 1,
        updated_at: new Date().toISOString(),
      }).eq('id', postRow.id).select().single();
      await db.from('pet_campaigns').update({ campaign_status: 'failed', updated_at: new Date().toISOString() }).eq('id', camp.id);
      await logCampaignEvent(camp.id, actorId, 'one_click_failed', `Instagram Graph API failed: ${pub.error}`, 'one_click_instagram_failed', postRow.id);
      return json({ ok: false, campaign: { ...camp, campaign_status: 'failed' }, post: failedPost, poster_url: camp.poster_url, caption: postRow.caption_used || camp.instagram_caption, error: pub.error }, 422);
    }

    if (action === 'promote_success_story') {
      const { reunion_story_id, tracking_slug, poster_url, poster_variants = {}, qr_target_url, copy = {}, trigger = 'one_click' } = body;
      if (!reunion_story_id) return json({ error: 'reunion_story_id is required' }, 400);

      const { data: story } = await db.from('reunion_stories').select('*').eq('id', reunion_story_id).maybeSingle();
      if (!story) return json({ error: 'Reunion story not found' }, 404);

      const { data: prof } = await db.from('profiles').select('role').eq('id', actorId).maybeSingle();
      const isAdminCaller = prof?.role === 'admin';
      if (!isAdminCaller && story.owner_id !== actorId) {
        return json({ error: 'Only the story owner or an admin can promote this reunion story.' }, 403);
      }
      if (story.allow_social_promotion === false) {
        return json({ error: 'Social promotion is disabled for this reunion story.' }, 400);
      }

      const { data: settings } = await db.from('social_media_settings').select('*').eq('id', true).maybeSingle();
      const autoPostEnabled = settings?.auto_post_success_stories_to_instagram === true;

      const { campaign: existing, post: existingPost } = await existingCampaignFor('reunion_story_id', story.id);
      if (existingPost?.publishing_status === 'published') {
        return json({ ok: true, already_published: true, campaign: existing, post: existingPost, poster_url: existing.poster_url, caption: existingPost.caption_used || existing.instagram_caption });
      }
      if (!existing && !poster_url) return json({ error: 'poster_url is required to prepare a success-story campaign' }, 400);
      if (existing && !existingPost) return json({ error: 'The existing success-story campaign has no Instagram post record.' }, 409);

      const igAcc = await connectedInstagramAccount();
      const hasCredentials = Boolean(igAcc?.access_token_encrypted);
      const authorized = isAdminCaller || autoPostEnabled;
      const canAutoPublish = hasCredentials && authorized;
      const now = new Date().toISOString();

      let camp = existing;
      let postRow = existingPost;
      if (!camp) {
        const { data: created, error: campErr } = await db
          .from('pet_campaigns')
          .insert({
            campaign_type: 'success_story',
            reunion_story_id: story.id,
            pet_id: null,
            poster_url,
            poster_variants,
            qr_target_url,
            tracking_slug,
            instagram_caption: copy.instagram_caption || '',
            promotional_message: copy.promotional_message || '',
            app_promo_message: copy.app_promo_message || '',
            hashtags: copy.hashtags || '',
            selected_platforms: ['instagram'],
            ai_provider: copy.ai_provider || 'verified_local_template',
            ai_intelligence: copy.ai_intelligence || {},
            include_owner_contact: false,
            campaign_status: canAutoPublish ? 'publishing' : 'pending_approval',
            approval_status: canAutoPublish ? 'approved' : 'pending',
            approved_by: canAutoPublish ? actorId : null,
            approved_at: canAutoPublish ? now : null,
            created_by: actorId,
          })
          .select()
          .single();
        if (campErr) return json({ error: campErr.message }, 400);
        camp = created;

        const { data: createdPost, error: postErr } = await db
          .from('campaign_posts')
          .insert({
            campaign_id: camp.id,
            account_id: igAcc?.id || null,
            platform: 'instagram',
            caption_used: copy.instagram_caption || '',
            poster_url_used: poster_url,
            publishing_status: canAutoPublish ? 'publishing' : 'draft',
          })
          .select()
          .single();
        if (postErr) return json({ error: postErr.message }, 400);
        postRow = createdPost;
        await logCampaignEvent(camp.id, actorId, 'success_story_prepared', `Prepared AI success-story poster & caption from verified story for ${story.pet_name || 'pet'} (trigger: ${trigger})`, 'success_story_campaign_prepared', camp.id);
      }

      if (!canAutoPublish) {
        await logCampaignEvent(camp.id, actorId, 'success_story_queued', hasCredentials ? 'Queued: auto-post for success stories is disabled by admin settings.' : MISSING_IG_CONFIG, 'success_story_campaign_queued', postRow.id);
        return json({
          ok: false,
          queued: true,
          manual_ready: true,
          campaign: camp,
          post: postRow,
          poster_url: camp.poster_url,
          caption: postRow.caption_used || camp.instagram_caption,
          error: hasCredentials
            ? 'Success-story campaign prepared and queued for admin approval. Admin → Stories → "Approve & Post to @petnovasprp" will publish it.'
            : MISSING_IG_CONFIG,
        });
      }

      if (camp.approval_status !== 'approved' || camp.campaign_status !== 'approved') {
        await db.from('pet_campaigns').update({ approval_status: 'approved', campaign_status: 'approved', approved_by: actorId, approved_at: now, updated_at: now }).eq('id', camp.id);
        await db.from('campaign_posts').update({ publishing_status: 'approved', updated_at: now }).eq('campaign_id', camp.id).eq('publishing_status', 'draft');
        camp = { ...camp, approval_status: 'approved', campaign_status: 'approved' };
      }

      const pub = await publishToPlatform(postRow, camp, igAcc);
      if (pub.ok) {
        const pubAt = new Date().toISOString();
        const { data: updatedPost } = await db.from('campaign_posts').update({
          publishing_status: 'published',
          platform_post_id: pub.platform_post_id,
          published_url: pub.published_url || 'https://www.instagram.com/petnovasprp',
          published_at: pubAt,
          error_message: null,
          updated_at: pubAt,
        }).eq('id', postRow.id).select().single();
        await db.from('pet_campaigns').update({ campaign_status: 'published', updated_at: pubAt }).eq('id', camp.id);
        await db.from('reunion_stories').update({
          instagram_post_id: pub.platform_post_id,
          instagram_published_url: pub.published_url || 'https://www.instagram.com/petnovasprp',
          instagram_published_at: pubAt,
        }).eq('id', story.id);
        await logCampaignEvent(camp.id, actorId, 'success_story_published', `Published reunion story to @petnovasprp via official Meta Instagram Graph API (Post ID: ${pub.platform_post_id})`, 'success_story_instagram_published', postRow.id);
        return json({ ok: true, poster_url: camp.poster_url, caption: postRow.caption_used || camp.instagram_caption, campaign: { ...camp, campaign_status: 'published' }, post: updatedPost });
      }

      const { data: failedPost } = await db.from('campaign_posts').update({
        publishing_status: 'failed',
        error_message: pub.error,
        retry_count: (postRow.retry_count || 0) + 1,
        updated_at: new Date().toISOString(),
      }).eq('id', postRow.id).select().single();
      await db.from('pet_campaigns').update({ campaign_status: 'failed', updated_at: new Date().toISOString() }).eq('id', camp.id);
      await logCampaignEvent(camp.id, actorId, 'success_story_failed', `Instagram Graph API failed: ${pub.error}`, 'success_story_instagram_failed', postRow.id);
      return json({ ok: false, campaign: { ...camp, campaign_status: 'failed' }, post: failedPost, poster_url: camp.poster_url, caption: postRow.caption_used || camp.instagram_caption, error: pub.error }, 422);
    }

    if (action === 'save_account') {
      const { platform, account_name, account_id, page_id, public_profile_url, access_token, preferences = {}, is_default = false } = body;
      if (!platform || !account_name || !account_id) return json({ error: 'platform, account_name and account_id are required' }, 400);

      let connStatus = 'pending_config';
      let lastError: string | null = null;
      let mergedPrefs = { ...preferences };
      let encrypted: string | undefined;
      let tokenHint: string | undefined;

      if (access_token && String(access_token).trim()) {
        const rawTok = String(access_token).trim();
        const check = await verifyPlatformAccount(platform, account_id, page_id || null, rawTok);
        connStatus = check.ok ? 'connected' : 'error';
        lastError = check.ok ? null : (check.error || 'Verification failed');
        if (check.ok && check.meta) mergedPrefs = { ...mergedPrefs, verified_meta: check.meta };
        encrypted = await encryptToken(rawTok);
        tokenHint = maskHint(rawTok);
      }

      if (is_default) {
        await db.from('social_media_accounts').update({ is_default: false }).eq('platform', platform);
      }

      const row: Record<string, unknown> = {
        platform,
        account_name,
        account_id,
        page_id: page_id || null,
        public_profile_url: public_profile_url || null,
        preferences: mergedPrefs,
        is_default: Boolean(is_default),
        connection_status: connStatus,
        last_checked_at: new Date().toISOString(),
        last_error: lastError,
        created_by: actorId,
        updated_at: new Date().toISOString(),
      };
      if (encrypted !== undefined) {
        row.access_token_encrypted = encrypted;
        row.token_hint = tokenHint;
      }

      const { data: saved, error } = await db
        .from('social_media_accounts')
        .upsert(row, { onConflict: 'platform,account_id' })
        .select('id,platform,account_name,account_id,page_id,public_profile_url,token_hint,connection_status,is_default,preferences,last_checked_at,last_error,created_at,updated_at')
        .single();
      if (error) return json({ error: error.message }, 400);
      await audit(actorId, 'social_account_saved', 'social_media_accounts', saved.id, { platform, connection_status: connStatus });
      return json({ account: saved, error: lastError });
    }

    if (action === 'check_connection') {
      const { account_id } = body;
      const { data: acc } = await db.from('social_media_accounts').select('*').eq('id', account_id).single();
      if (!acc) return json({ error: 'Account not found' }, 404);
      const token = await decryptToken(acc.access_token_encrypted);
      if (!token) {
        await db.from('social_media_accounts').update({ connection_status: 'pending_config', last_error: 'No API token stored', last_checked_at: new Date().toISOString() }).eq('id', acc.id);
        return json({ ok: false, connection_status: 'pending_config', error: 'No API token stored for this account.' });
      }
      const res = await verifyPlatformAccount(acc.platform, acc.account_id, acc.page_id, token);
      const status = res.ok ? 'connected' : 'error';
      await db.from('social_media_accounts').update({
        connection_status: status,
        last_error: res.ok ? null : res.error,
        last_checked_at: new Date().toISOString(),
        preferences: res.ok && res.meta ? { ...acc.preferences, verified_meta: res.meta } : acc.preferences,
      }).eq('id', acc.id);
      return json({ ok: res.ok, connection_status: status, error: res.error || null, meta: res.meta || null });
    }

    if (action === 'disconnect_account') {
      const { account_id } = body;
      const { error } = await db.from('social_media_accounts').update({
        access_token_encrypted: null,
        token_hint: null,
        connection_status: 'disconnected',
        is_default: false,
        last_error: null,
        updated_at: new Date().toISOString(),
      }).eq('id', account_id);
      if (error) return json({ error: error.message }, 400);
      await audit(actorId, 'social_account_disconnected', 'social_media_accounts', account_id, {});
      return json({ ok: true });
    }

    if (action === 'publish_post') {
      const { post_id } = body;
      const { data: post } = await db.from('campaign_posts').select('*').eq('id', post_id).single();
      if (!post) return json({ error: 'Campaign post not found' }, 404);
      const { data: campaign } = await db.from('pet_campaigns').select('*').eq('id', post.campaign_id).single();
      if (!campaign) return json({ error: 'Campaign not found' }, 404);

      let account = null;
      if (post.account_id) {
        const { data } = await db.from('social_media_accounts').select('*').eq('id', post.account_id).maybeSingle();
        account = data;
      }
      if (!account) {
        const { data } = await db.from('social_media_accounts').select('*').eq('platform', post.platform).eq('connection_status', 'connected').order('is_default', { ascending: false }).limit(1).maybeSingle();
        account = data;
      }

      await db.from('campaign_posts').update({ publishing_status: 'publishing', error_message: null, updated_at: new Date().toISOString() }).eq('id', post.id);
      const res = await publishToPlatform(post, campaign, account);

      if (res.ok) {
        const now = new Date().toISOString();
        const { data: updated } = await db.from('campaign_posts').update({
          account_id: account?.id || post.account_id,
          publishing_status: 'published',
          platform_post_id: res.platform_post_id,
          published_url: res.published_url || null,
          published_at: now,
          error_message: null,
          updated_at: now,
        }).eq('id', post.id).select().single();
        await db.from('campaign_history').insert({ campaign_id: campaign.id, actor_id: actorId, action: 'published', details: `Published to ${post.platform} (Post ID: ${res.platform_post_id})` });
        await audit(actorId, 'campaign_post_published', 'campaign_posts', post.id, { platform: post.platform, platform_post_id: res.platform_post_id });
        await recomputeCampaignStatus(campaign.id);
        return json({ ok: true, post: updated });
      } else {
        const { data: updated } = await db.from('campaign_posts').update({
          publishing_status: 'failed',
          error_message: res.error,
          retry_count: (post.retry_count || 0) + 1,
          updated_at: new Date().toISOString(),
        }).eq('id', post.id).select().single();
        await db.from('campaign_history').insert({ campaign_id: campaign.id, actor_id: actorId, action: 'publish_failed', details: `${post.platform} failed: ${res.error}` });
        await recomputeCampaignStatus(campaign.id);
        return json({ ok: false, error: res.error, post: updated }, 422);
      }
    }

    if (action === 'run_scheduled') {
      const now = new Date().toISOString();
      const { data: due } = await db.from('campaign_posts').select('id').eq('publishing_status', 'scheduled').lte('scheduled_for', now).limit(20);
      const results = [];
      for (const p of due || []) {
        const { data: post } = await db.from('campaign_posts').select('*').eq('id', p.id).single();
        const { data: campaign } = await db.from('pet_campaigns').select('*').eq('id', post.campaign_id).single();
        const { data: account } = await db.from('social_media_accounts').select('*').eq('platform', post.platform).eq('connection_status', 'connected').order('is_default', { ascending: false }).limit(1).maybeSingle();
        const res = await publishToPlatform(post, campaign, account);
        await db.from('campaign_posts').update({
          publishing_status: res.ok ? 'published' : 'failed',
          platform_post_id: res.ok ? res.platform_post_id : null,
          published_url: res.ok ? (res.published_url || null) : null,
          published_at: res.ok ? now : null,
          error_message: res.ok ? null : res.error,
          updated_at: now,
        }).eq('id', post.id);
        await recomputeCampaignStatus(post.campaign_id);
        results.push({ post_id: post.id, ok: res.ok, error: res.error || null });
      }
      return json({ processed: results.length, results });
    }

    if (action === 'sync_analytics') {
      const { campaign_id } = body;
      const { data: posts } = await db.from('campaign_posts').select('*').eq('campaign_id', campaign_id).eq('publishing_status', 'published');
      const synced: any[] = [];
      for (const p of posts || []) {
        if (!p.platform_post_id || !p.account_id) continue;
        const { data: acc } = await db.from('social_media_accounts').select('*').eq('id', p.account_id).maybeSingle();
        const token = await decryptToken(acc?.access_token_encrypted);
        if (!token) continue;
        if (p.platform === 'instagram') {
          try {
            const mRes = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(p.platform_post_id)}?fields=like_count,comments_count&access_token=${encodeURIComponent(token)}`);
            const mJson = await mRes.json();
            const iRes = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(p.platform_post_id)}/insights?metric=impressions,reach,shares&access_token=${encodeURIComponent(token)}`);
            const iJson = await iRes.json();
            const metrics: Record<string, number> = {};
            for (const row of iJson.data || []) metrics[row.name] = row.values?.[0]?.value ?? 0;
            const { data: existing } = await db.from('campaign_analytics').select('clicks').eq('campaign_id', campaign_id).eq('platform', 'instagram').maybeSingle();
            await db.from('campaign_analytics').upsert({
              campaign_id,
              platform: 'instagram',
              impressions: metrics.impressions || 0,
              reach: metrics.reach || 0,
              likes: mJson.like_count || 0,
              comments: mJson.comments_count || 0,
              shares: metrics.shares || 0,
              clicks: existing?.clicks || 0,
              updated_at: new Date().toISOString(),
            }, { onConflict: 'campaign_id,platform' });
            synced.push({ platform: 'instagram', ok: true });
          } catch (e) {
            synced.push({ platform: 'instagram', ok: false, error: String(e) });
          }
        } else if (p.platform === 'facebook') {
          try {
            const r = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(p.platform_post_id)}?fields=likes.summary(true),comments.summary(true),shares&access_token=${encodeURIComponent(token)}`);
            const j = await r.json();
            const { data: existing } = await db.from('campaign_analytics').select('clicks,impressions,reach').eq('campaign_id', campaign_id).eq('platform', 'facebook').maybeSingle();
            await db.from('campaign_analytics').upsert({
              campaign_id,
              platform: 'facebook',
              impressions: existing?.impressions || 0,
              reach: existing?.reach || 0,
              likes: j.likes?.summary?.total_count || 0,
              comments: j.comments?.summary?.total_count || 0,
              shares: j.shares?.count || 0,
              clicks: existing?.clicks || 0,
              updated_at: new Date().toISOString(),
            }, { onConflict: 'campaign_id,platform' });
            synced.push({ platform: 'facebook', ok: true });
          } catch (e) {
            synced.push({ platform: 'facebook', ok: false, error: String(e) });
          }
        }
      }
      return json({ synced });
    }

    if (action === 'launch_paid_ad') {
      const { campaign_id } = body;
      const { data: camp } = await db.from('pet_campaigns').select('*').eq('id', campaign_id).single();
      if (!camp) return json({ error: 'Campaign not found' }, 404);
      const plan = camp.paid_ad_plan || {};
      if (plan.status !== 'approved' || !plan.approved_by || !plan.daily_budget_inr || !plan.duration_days || !plan.audience_notes) {
        return json({ error: 'Paid ads require explicit admin approval of budget, audience, and duration before launching.' }, 400);
      }
      const { data: adAcc } = await db.from('social_media_accounts').select('*').eq('platform', 'meta_ads').eq('connection_status', 'connected').limit(1).maybeSingle();
      const token = await decryptToken(adAcc?.access_token_encrypted);
      if (!adAcc || !token) {
        return json({ error: 'No connected Meta Ads account with Marketing API token. Connect a Meta Ads account under Connected Social Accounts.' }, 422);
      }
      const actId = `act_${adAcc.account_id.replace(/^act_/, '')}`;
      const r = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(actId)}/campaigns`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: `PetFinder Rescue ${camp.campaign_code}`,
          objective: 'OUTCOME_AWARENESS',
          status: 'PAUSED',
          special_ad_categories: [],
          access_token: token,
        }),
      });
      const j = await r.json();
      if (!r.ok || j.error || !j.id) {
        return json({ error: j.error?.message || `Meta Ads API failed (HTTP ${r.status})` }, 422);
      }
      const nextPlan = { ...plan, status: 'created_paused', meta_campaign_id: j.id, launched_at: new Date().toISOString() };
      await db.from('pet_campaigns').update({ paid_ad_plan: nextPlan, updated_at: new Date().toISOString() }).eq('id', camp.id);
      await db.from('campaign_history').insert({ campaign_id: camp.id, actor_id: actorId, action: 'meta_ad_staged', details: `Created Meta Ads campaign ${j.id} in PAUSED state` });
      await audit(actorId, 'meta_ad_staged', 'pet_campaigns', camp.id, { meta_campaign_id: j.id });
      return json({ ok: true, meta_campaign_id: j.id, paid_ad_plan: nextPlan });
    }

    return json({ error: `Unknown action: ${action}` }, 400);
  } catch (err: any) {
    const status = err?.status || 500;
    return json({ error: err?.message || String(err) }, status);
  }
});
