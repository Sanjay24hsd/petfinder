import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle, CheckCircle2, Clock, Copy, Download, ExternalLink,
  Megaphone, RefreshCw, Send, Share2, ShieldAlert, Sparkles,
} from 'lucide-react';
import { useAuth } from '../../lib/auth';
import { Empty, Spinner } from '../Common';
import OneClickInstagram from '../OneClickInstagram';
import { copyText, fmtDate, placeholderImg, whatsappLink } from '../../lib/util';
import { isMigrationRequiredError } from '../../lib/petnovaApi';
import { generateAndUploadCampaignPosters, POSTER_SIZES } from '../../lib/posterGenerator';
import {
  approveCampaignAction,
  createCampaignRecord,
  generateSocialCampaignAI,
  generateSuccessStoryCampaignAI,
  getCampaignReportContext,
  invokeSocialEdge,
  listSocialDashboardData,
  savePaidAdApproval,
  scheduleCampaignAction,
  updateCampaignCopyAndPlatforms,
} from '../../lib/socialCampaignApi';
import {
  CampaignAnalyticsTab,
  CampaignApprovalTab,
  CampaignHistoryTab,
  CampaignSchedulerTab,
  ConnectedAccountsTab,
  SocialDashboardTab,
  SocialSettingsTab,
} from './SocialCampaignParts';

const SUB_TABS = [
  ['dashboard', 'Social Media Dashboard'],
  ['accounts', 'Connected Social Accounts'],
  ['generator', 'AI Campaign Generator'],
  ['preview', 'Post Preview & Editor'],
  ['approval', 'Campaign Approval'],
  ['scheduler', 'Campaign Scheduler'],
  ['history', 'Campaign History'],
  ['analytics', 'Campaign Analytics'],
  ['settings', 'Social Media Settings'],
];

const PLATFORMS = [
  ['instagram', 'Instagram'],
  ['facebook', 'Facebook Page'],
  ['whatsapp', 'WhatsApp'],
  ['x', 'X (Twitter)'],
  ['telegram', 'Telegram'],
];

export default function SocialMediaManager() {
  const { user } = useAuth();
  const [subTab, setSubTab] = useState('dashboard');
  const [data, setData] = useState(null);
  const [migrationMissing, setMigrationMissing] = useState(false);
  const [loadErr, setLoadErr] = useState('');
  const [activeCampaignId, setActiveCampaignId] = useState(null);

  const reload = useCallback(async () => {
    setLoadErr('');
    setMigrationMissing(false);
    try {
      const res = await listSocialDashboardData();
      setData(res);
      setActiveCampaignId((prev) => prev || res.campaigns[0]?.id || null);
    } catch (e) {
      if (isMigrationRequiredError(e)) setMigrationMissing(true);
      else setLoadErr(e?.message || 'Could not load Social Media Campaigns.');
      setData({ campaigns: [], posts: [], analytics: [], history: [], accounts: [], settings: {}, lostReports: [], rescueOrgs: [] });
    }
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  if (!data) return <Spinner />;

  if (migrationMissing) {
    return (
      <div className="card space-y-3 border-2 border-amber-300 bg-amber-50 text-amber-950">
        <h2 className="flex items-center gap-2 text-xl font-extrabold">
          <AlertTriangle className="h-5 w-5 text-amber-600" /> Social Media Campaigns Migration Needed
        </h2>
        <p className="text-sm">
          Run <code>backend/supabase/migrations/005_social_media_campaigns.sql</code> and then <code>backend/supabase/migrations/006_community_instagram_success_stories.sql</code> in your Supabase SQL Editor once to activate Social Media Campaigns, success-story promotion, account storage, click tracking, and analytics.
        </p>
      </div>
    );
  }

  const activeCampaign = data.campaigns.find((c) => c.id === activeCampaignId) || data.campaigns[0] || null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2 rounded-3xl bg-white p-3 shadow-card">
        {SUB_TABS.map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setSubTab(k)}
            className={`rounded-full px-3.5 py-2 text-xs font-bold transition ${
              subTab === k ? 'bg-cocoa text-white' : 'bg-cream text-cocoa hover:text-nova'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {loadErr && <p className="rounded-2xl bg-red-100 p-3 text-sm text-red-700">{loadErr}</p>}

      {subTab === 'dashboard' && (
        <SocialDashboardTab
          campaigns={data.campaigns}
          posts={data.posts}
          analytics={data.analytics}
          history={data.history}
          onGoGenerator={() => setSubTab('generator')}
          onOpenCampaign={(c) => { setActiveCampaignId(c.id); setSubTab('preview'); }}
        />
      )}

      {subTab === 'accounts' && (
        <ConnectedAccountsTab accounts={data.accounts} settings={data.settings} reload={reload} />
      )}

      {subTab === 'generator' && (
        <CampaignGeneratorTab
          userId={user.id}
          lostReports={data.lostReports}
          rescueOrgs={data.rescueOrgs}
          settings={data.settings}
          onGenerated={(camp) => {
            setActiveCampaignId(camp.id);
            reload();
            setSubTab('preview');
          }}
        />
      )}

      {subTab === 'preview' && (
        <PostPreviewEditorTab
          adminId={user.id}
          campaign={activeCampaign}
          campaigns={data.campaigns}
          posts={data.posts}
          accounts={data.accounts}
          settings={data.settings}
          onSelectCampaign={setActiveCampaignId}
          reload={reload}
        />
      )}

      {subTab === 'approval' && (
        <CampaignApprovalTab
          campaigns={data.campaigns}
          adminId={user.id}
          reload={reload}
          onInspect={(c) => { setActiveCampaignId(c.id); setSubTab('preview'); }}
        />
      )}

      {subTab === 'scheduler' && (
        <CampaignSchedulerTab campaigns={data.campaigns} posts={data.posts} adminId={user.id} reload={reload} />
      )}

      {subTab === 'history' && (
        <CampaignHistoryTab
          campaigns={data.campaigns}
          posts={data.posts}
          adminId={user.id}
          reload={reload}
          onInspect={(c) => { setActiveCampaignId(c.id); setSubTab('preview'); }}
        />
      )}

      {subTab === 'analytics' && (
        <CampaignAnalyticsTab
          campaigns={data.campaigns}
          analytics={data.analytics}
          rescueOrgs={data.rescueOrgs}
          reload={reload}
        />
      )}

      {subTab === 'settings' && <SocialSettingsTab settings={data.settings} reload={reload} />}
    </div>
  );
}

function CampaignGeneratorTab({ userId, lostReports, rescueOrgs, settings, onGenerated }) {
  const [selectedId, setSelectedId] = useState(lostReports[0]?.id || '');
  const [platforms, setPlatforms] = useState(['instagram', 'facebook', 'whatsapp', 'x', 'telegram']);
  const [includeContact, setIncludeContact] = useState(false);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');

  const report = lostReports.find((r) => r.id === selectedId) || lostReports[0] || null;
  if (!report) {
    return <Empty>No approved lost-pet reports found yet. Once a pet is reported lost, generate a rescue campaign here.</Empty>;
  }

  const togglePlat = (p) =>
    setPlatforms((prev) => (prev.includes(p) ? (prev.length > 1 ? prev.filter((x) => x !== p) : prev) : [...prev, p]));

  async function generate(e) {
    e.preventDefault();
    setErr('');
    if (!report.allow_social_promotion) {
      return setErr('The pet owner opted out of automated social promotion for this report.');
    }
    try {
      const slug = crypto.randomUUID().replace(/-/g, '').slice(0, 10);
      const trackingUrl = `${window.location.origin}/c/${slug}`;

      let consentedContact = '';
      if (includeContact && report.share_contact_in_campaigns) {
        setBusy('Verifying owner privacy consent…');
        const ctx = await getCampaignReportContext(report.id).catch(() => null);
        if (ctx?.owner_contact_allowed && ctx?.contact?.phone) {
          consentedContact = `${ctx.contact.name || 'Owner'}: ${ctx.contact.phone}`;
        }
      }

      setBusy('Generating verified AI captions, hashtags & campaign intelligence…');
      const copy = await generateSocialCampaignAI({
        report,
        trackingUrl,
        settings,
        consentedContact,
        rescueOrgs,
      });

      setBusy('Rendering 4 platform rescue posters from actual pet photo & QR tag…');
      const posterVariants = await generateAndUploadCampaignPosters({
        uid: userId,
        report,
        headline: copy.ai_intelligence?.poster_headline,
        trackingUrl,
        settings,
        consentedContact,
      });

      setBusy('Saving campaign draft for admin preview & approval…');
      const camp = await createCampaignRecord({
        report,
        trackingSlug: slug,
        posterUrl: posterVariants.instagram_square || report.photos?.[0] || null,
        posterVariants,
        qrTargetUrl: trackingUrl,
        copy,
        selectedPlatforms: platforms,
        includeOwnerContact: Boolean(consentedContact),
        adminId: userId,
        requireApproval: settings?.require_admin_approval !== false,
      });

      onGenerated(camp);
    } catch (x) {
      setErr(x?.message || 'Failed to generate campaign.');
    } finally {
      setBusy('');
    }
  }

  return (
    <form onSubmit={generate} className="card space-y-5">
      <div>
        <h2 className="text-2xl font-extrabold">AI Rescue Campaign &amp; Poster Generator</h2>
        <p className="text-sm text-cocoa-soft">Uses ONLY verified lost-pet report facts and the owner&apos;s actual uploaded pet photograph. Never invents details or leaks hidden phone numbers.</p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <label>
          <span className="label">Select Lost-Pet Report *</span>
          <select className="input" value={report.id} onChange={(e) => { setSelectedId(e.target.value); setIncludeContact(false); }}>
            {lostReports.map((r) => (
              <option key={r.id} value={r.id}>
                {r.report_code} — {r.pet_name || r.species} ({r.city})
              </option>
            ))}
          </select>
        </label>
        <div className="flex items-center gap-3 rounded-2xl bg-cream p-3">
          <img src={report.photos?.[0] || placeholderImg} alt="" className="h-16 w-16 rounded-xl object-cover" />
          <div className="text-xs">
            <p className="font-extrabold">{report.pet_name || report.species} · {[report.breed, report.color].filter(Boolean).join(' · ')}</p>
            <p className="text-cocoa-soft">{[report.locality, report.city].filter(Boolean).join(', ')} · {fmtDate(report.last_seen)}</p>
            <p className="mt-0.5 font-bold">
              Social consent: {report.allow_social_promotion !== false ? 'Granted ✓' : 'Opted Out'} · Contact consent: {report.share_contact_in_campaigns ? 'Allowed' : 'Private'}
            </p>
          </div>
        </div>
      </div>

      <div>
        <span className="label">Target Platforms</span>
        <div className="flex flex-wrap gap-2">
          {PLATFORMS.map(([k, lbl]) => (
            <label key={k} className={`flex cursor-pointer items-center gap-2 rounded-full border px-4 py-2 text-xs font-bold ${platforms.includes(k) ? 'border-nova bg-nova/10 text-nova-dark' : 'border-cocoa/15'}`}>
              <input type="checkbox" checked={platforms.includes(k)} onChange={() => togglePlat(k)} /> {lbl}
            </label>
          ))}
        </div>
      </div>

      <label className={`flex items-center gap-2 rounded-2xl p-3 text-xs font-bold ${report.share_contact_in_campaigns ? 'bg-green-50 text-green-900' : 'bg-sand text-cocoa-soft'}`}>
        <input
          type="checkbox"
          disabled={!report.share_contact_in_campaigns}
          checked={includeContact && report.share_contact_in_campaigns}
          onChange={(e) => setIncludeContact(e.target.checked)}
        />
        Include owner contact number in poster/captions (only unlocked when owner explicitly consented on their report)
      </label>

      {err && <p className="rounded-2xl bg-red-100 p-3 text-sm text-red-700">{err}</p>}
      <button type="submit" disabled={Boolean(busy)} className="btn-primary w-full">
        <Sparkles className="h-4 w-4" /> {busy || 'Generate AI Posters, Captions & Campaign'}
      </button>

      <OneClickInstagram report={report} settings={settings} />
    </form>
  );
}

function PostPreviewEditorTab({ adminId, campaign, campaigns, posts, accounts, settings, onSelectCampaign, reload }) {
  const [sizeKey, setSizeKey] = useState('instagram_square');
  const [edit, setEdit] = useState(null);
  const [schedDt, setSchedDt] = useState('');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [adForm, setAdForm] = useState({ daily_budget_inr: 250, duration_days: 3, target_city: 'Bengaluru', target_radius_km: 10, audience_notes: 'Local pet owners & rescue volunteers within 10 km', confirm: false });

  if (!campaign) {
    return <Empty>No campaign selected. Generate one in AI Campaign Generator first.</Empty>;
  }

  const cur = edit?.id === campaign.id ? edit : {
    id: campaign.id,
    instagram_caption: campaign.instagram_caption || '',
    facebook_caption: campaign.facebook_caption || '',
    whatsapp_message: campaign.whatsapp_message || '',
    x_caption: campaign.x_caption || '',
    telegram_message: campaign.telegram_message || '',
    hashtags: campaign.hashtags || '',
  };

  const campPosts = posts.filter((p) => p.campaign_id === campaign.id);
  const trackingUrl = campaign.qr_target_url || `${window.location.origin}/c/${campaign.tracking_slug}`;
  const posterPreviewUrl = campaign.poster_variants?.[sizeKey] || campaign.poster_url || placeholderImg;

  async function saveEdits() {
    setBusy('Saving edits…'); setMsg(''); setErr('');
    try {
      await updateCampaignCopyAndPlatforms({
        campaignId: campaign.id,
        patch: {
          instagram_caption: cur.instagram_caption,
          facebook_caption: cur.facebook_caption,
          whatsapp_message: cur.whatsapp_message,
          x_caption: cur.x_caption,
          telegram_message: cur.telegram_message,
          hashtags: cur.hashtags,
        },
        adminId,
      });
      setMsg('Campaign captions saved.');
      reload();
    } catch (x) { setErr(x.message); } finally { setBusy(''); }
  }

  async function regenerateCopy() {
    const isSuccess = campaign.campaign_type === 'success_story';
    if (isSuccess ? !campaign.reunion_story : !campaign.lost_report) return;
    setBusy('Regenerating AI captions…'); setMsg(''); setErr('');
    try {
      const next = isSuccess
        ? await generateSuccessStoryCampaignAI({ story: campaign.reunion_story, trackingUrl, settings })
        : await generateSocialCampaignAI({ report: campaign.lost_report, trackingUrl, settings });
      setEdit({
        id: campaign.id,
        instagram_caption: next.instagram_caption,
        facebook_caption: next.facebook_caption,
        whatsapp_message: next.whatsapp_message,
        x_caption: next.x_caption,
        telegram_message: next.telegram_message,
        hashtags: next.hashtags,
      });
      await updateCampaignCopyAndPlatforms({
        campaignId: campaign.id,
        patch: {
          instagram_caption: next.instagram_caption,
          facebook_caption: next.facebook_caption,
          whatsapp_message: next.whatsapp_message,
          x_caption: next.x_caption,
          telegram_message: next.telegram_message,
          hashtags: next.hashtags,
          ai_provider: next.ai_provider,
          ai_intelligence: next.ai_intelligence,
        },
        adminId,
      });
      setMsg('Regenerated grounded AI copy.');
      reload();
    } catch (x) { setErr(x.message); } finally { setBusy(''); }
  }

  async function regeneratePoster() {
    const isSuccess = campaign.campaign_type === 'success_story';
    if (isSuccess ? !campaign.reunion_story : !campaign.lost_report) return;
    setBusy('Regenerating branded posters…'); setMsg(''); setErr('');
    try {
      const variants = await generateAndUploadCampaignPosters({
        uid: adminId,
        report: isSuccess ? null : campaign.lost_report,
        story: isSuccess ? campaign.reunion_story : null,
        theme: isSuccess ? 'success_story' : 'lost_alert',
        feedbackQuote: isSuccess ? campaign.reunion_story.story : '',
        headline: campaign.ai_intelligence?.poster_headline,
        trackingUrl,
        settings,
      });
      await updateCampaignCopyAndPlatforms({
        campaignId: campaign.id,
        patch: { poster_url: variants.instagram_square || campaign.poster_url, poster_variants: variants },
        adminId,
      });
      setMsg('Regenerated and uploaded all 4 poster sizes.');
      reload();
    } catch (x) { setErr(x.message); } finally { setBusy(''); }
  }

  async function publishPost(postId) {
    setBusy('Publishing via official platform API…'); setMsg(''); setErr('');
    try {
      const res = await invokeSocialEdge({ action: 'publish_post', post_id: postId });
      setMsg(`Published successfully! Platform Post ID: ${res.post?.platform_post_id}`);
      reload();
    } catch (x) {
      setErr(x.message);
      reload();
    } finally { setBusy(''); }
  }

  async function approvePaidPlan(e) {
    e.preventDefault();
    if (!adForm.confirm) return setErr('Tick the explicit paid-ad approval checkbox first.');
    setBusy('Saving explicit paid-ad approval…'); setErr(''); setMsg('');
    try {
      await savePaidAdApproval(campaign.id, adForm, adminId);
      setMsg('Paid ad plan approved (no budget spent yet).');
      reload();
    } catch (x) { setErr(x.message); } finally { setBusy(''); }
  }

  async function stagePaidMetaAd() {
    setBusy('Staging PAUSED Meta Ad campaign…'); setErr(''); setMsg('');
    try {
      const res = await invokeSocialEdge({ action: 'launch_paid_ad', campaign_id: campaign.id });
      setMsg(`Meta Ads campaign staged in PAUSED state (ID: ${res.meta_campaign_id}).`);
      reload();
    } catch (x) { setErr(x.message); } finally { setBusy(''); }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <select className="input max-w-md" value={campaign.id} onChange={(e) => { setEdit(null); onSelectCampaign(e.target.value); }}>
          {campaigns.map((c) => <option key={c.id} value={c.id}>{c.campaign_code} — {c.campaign_type === 'success_story' ? `Reunion: ${c.reunion_story?.pet_name || ''}` : (c.lost_report?.pet_name || c.lost_report?.species)} ({c.campaign_status})</option>)}
        </select>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={regenerateCopy} disabled={Boolean(busy)} className="btn-ghost !py-2 text-xs"><RefreshCw className="h-3.5 w-3.5" /> Regenerate Caption</button>
          <button type="button" onClick={regeneratePoster} disabled={Boolean(busy)} className="btn-ghost !py-2 text-xs"><Sparkles className="h-3.5 w-3.5" /> Regenerate Poster</button>
          {campaign.approval_status !== 'approved' && (
            <button type="button" onClick={async () => { await approveCampaignAction(campaign.id, adminId); setMsg('Campaign approved.'); reload(); }} className="btn-primary !py-2 text-xs">
              <CheckCircle2 className="h-3.5 w-3.5" /> Approve Campaign
            </button>
          )}
        </div>
      </div>

      {busy && <p className="rounded-2xl bg-sand p-3 text-sm font-bold">{busy}</p>}
      {msg && <p className="rounded-2xl bg-green-50 p-3 text-sm text-green-900">{msg}</p>}
      {err && <p className="rounded-2xl bg-red-100 p-3 text-sm text-red-700">{err}</p>}

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="card space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-extrabold">Poster Preview ({POSTER_SIZES[sizeKey]?.label})</h3>
            <a href={posterPreviewUrl} download={`petfinder-${campaign.campaign_code}-${sizeKey}.png`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs font-bold text-nova hover:underline">
              <Download className="h-3.5 w-3.5" /> Download PNG
            </a>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {Object.entries(POSTER_SIZES).map(([k, v]) => (
              <button key={k} type="button" onClick={() => setSizeKey(k)} className={`rounded-full px-3 py-1 text-xs font-bold ${sizeKey === k ? 'bg-nova text-white' : 'bg-cream'}`}>
                {v.label.split(' ')[0]} {v.width}×{v.height}
              </button>
            ))}
          </div>
          <img src={posterPreviewUrl} alt="Generated missing pet rescue poster" className="mx-auto max-h-[460px] rounded-2xl object-contain shadow-card" />
          <p className="text-xs text-cocoa-soft">Tracked Link: <code>{trackingUrl}</code></p>
        </div>

        <div className="card space-y-3">
          <h3 className="font-extrabold">Platform Captions &amp; Hashtags</h3>
          <label><span className="label">Instagram Caption</span><textarea rows={4} className="input text-xs" value={cur.instagram_caption} onChange={(e) => setEdit({ ...cur, instagram_caption: e.target.value })} /></label>
          <label><span className="label">Facebook Page Caption</span><textarea rows={3} className="input text-xs" value={cur.facebook_caption} onChange={(e) => setEdit({ ...cur, facebook_caption: e.target.value })} /></label>
          <label><span className="label">X (Twitter) Caption (≤280 chars)</span><textarea rows={2} maxLength={280} className="input text-xs" value={cur.x_caption} onChange={(e) => setEdit({ ...cur, x_caption: e.target.value })} /></label>
          <label><span className="label">WhatsApp &amp; Telegram Message</span><textarea rows={2} className="input text-xs" value={cur.whatsapp_message} onChange={(e) => setEdit({ ...cur, whatsapp_message: e.target.value, telegram_message: e.target.value })} /></label>
          <label><span className="label">Hashtags</span><input className="input text-xs" value={cur.hashtags} onChange={(e) => setEdit({ ...cur, hashtags: e.target.value })} /></label>
          <div className="flex flex-wrap gap-2 pt-1">
            <button type="button" onClick={saveEdits} className="btn-primary !py-2 text-xs">Save Caption Edits</button>
            <input type="datetime-local" className="input !w-auto !py-1.5 text-xs" value={schedDt} onChange={(e) => setSchedDt(e.target.value)} />
            <button
              type="button"
              disabled={!schedDt || campaign.approval_status !== 'approved'}
              onClick={async () => { await scheduleCampaignAction(campaign.id, new Date(schedDt).toISOString(), adminId); setMsg('Campaign scheduled.'); reload(); }}
              className="btn-ghost !py-2 text-xs"
            >
              <Clock className="h-3.5 w-3.5" /> Schedule Campaign
            </button>
          </div>
        </div>
      </div>

      {/* Multi-Platform Publishing & Authorized Sharing */}
      <div className="card space-y-4">
        <h3 className="text-xl font-extrabold">Multi-Platform Publishing &amp; Manual Ready Kit</h3>
        <div className="grid gap-4 md:grid-cols-2">
          {campPosts.map((p) => {
            const hasConnected = accounts.some((a) => a.platform === p.platform && a.connection_status === 'connected');
            return (
              <div key={p.id} className="space-y-2 rounded-2xl bg-cream p-4 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-extrabold uppercase">{p.platform}</span>
                  <span className="badge bg-white">{p.publishing_status}</span>
                </div>
                {p.platform_post_id && (
                  <p className="text-green-800">
                    <b>Post ID:</b> {p.platform_post_id} · {fmtDate(p.published_at)}
                    {p.published_url && <> · <a href={p.published_url} target="_blank" rel="noreferrer" className="underline">View Post</a></>}
                  </p>
                )}
                {p.error_message && <p className="rounded-xl bg-red-100 p-2 text-red-700">{p.error_message}</p>}

                <div className="flex flex-wrap gap-2 pt-1">
                  {['instagram', 'facebook', 'telegram', 'x'].includes(p.platform) && (
                    <button
                      type="button"
                      disabled={campaign.approval_status !== 'approved' || Boolean(busy)}
                      onClick={() => publishPost(p.id)}
                      className="btn-primary !px-3.5 !py-1.5 text-xs"
                    >
                      <Send className="h-3.5 w-3.5" /> {p.publishing_status === 'failed' ? 'Retry Publish' : hasConnected ? 'Publish Now via API' : 'Attempt API Publish'}
                    </button>
                  )}
                  {p.platform === 'whatsapp' && (
                    <a href={whatsappLink(p.caption_used || cur.whatsapp_message)} target="_blank" rel="noreferrer" className="btn-ghost !bg-green-50 !px-3.5 !py-1.5 text-xs !text-green-800">
                      <Share2 className="h-3.5 w-3.5" /> Share on WhatsApp
                    </a>
                  )}
                  {p.platform === 'instagram' && (
                    <a href="https://www.instagram.com/petnovasprp" target="_blank" rel="noreferrer" className="btn-ghost !px-3.5 !py-1.5 text-xs">
                      <ExternalLink className="h-3.5 w-3.5" /> Open @petnovasprp
                    </a>
                  )}
                  {p.platform === 'x' && (
                    <a href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(p.caption_used || cur.x_caption)}`} target="_blank" rel="noreferrer" className="btn-ghost !px-3.5 !py-1.5 text-xs">
                      <ExternalLink className="h-3.5 w-3.5" /> Open X Share Intent
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={async () => { await copyText(p.caption_used || cur.instagram_caption); setMsg(`Copied ${p.platform} caption for manual posting.`); }}
                    className="btn-ghost !px-3.5 !py-1.5 text-xs"
                  >
                    <Copy className="h-3.5 w-3.5" /> Copy Manual Caption
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Paid Advertising Module (Strict Human Budget Approval Required) */}
      <div className="card space-y-4 border-2 border-cocoa/10">
        <div className="flex items-start gap-2">
          <Megaphone className="mt-0.5 h-5 w-5 text-nova" />
          <div>
            <h3 className="text-lg font-extrabold">Paid Meta Ads Integration (Explicit Admin Approval Required)</h3>
            <p className="text-xs text-cocoa-soft">No advertising budget is ever spent automatically. Approve budget, audience, and duration below to stage a PAUSED Meta Ads campaign.</p>
          </div>
        </div>
        <form onSubmit={approvePaidPlan} className="grid gap-3 md:grid-cols-4">
          <label><span className="label">Daily Budget (INR)</span><input type="number" min={100} className="input text-xs" value={adForm.daily_budget_inr} onChange={(e) => setAdForm({ ...adForm, daily_budget_inr: Number(e.target.value) })} /></label>
          <label><span className="label">Duration (Days)</span><input type="number" min={1} max={30} className="input text-xs" value={adForm.duration_days} onChange={(e) => setAdForm({ ...adForm, duration_days: Number(e.target.value) })} /></label>
          <label><span className="label">Target City</span><input className="input text-xs" value={adForm.target_city} onChange={(e) => setAdForm({ ...adForm, target_city: e.target.value })} /></label>
          <label><span className="label">Radius (km)</span><input type="number" min={1} max={50} className="input text-xs" value={adForm.target_radius_km} onChange={(e) => setAdForm({ ...adForm, target_radius_km: Number(e.target.value) })} /></label>
          <label className="md:col-span-4"><span className="label">Target Audience Description</span><input className="input text-xs" value={adForm.audience_notes} onChange={(e) => setAdForm({ ...adForm, audience_notes: e.target.value })} /></label>
          <label className="flex items-center gap-2 text-xs font-bold md:col-span-4">
            <input type="checkbox" checked={adForm.confirm} onChange={(e) => setAdForm({ ...adForm, confirm: e.target.checked })} />
            I explicitly approve this ₹{adForm.daily_budget_inr}/day × {adForm.duration_days} day budget and target audience.
          </label>
          <div className="flex flex-wrap gap-2 md:col-span-4">
            <button type="submit" className="btn-ghost !py-2 text-xs"><ShieldAlert className="h-3.5 w-3.5" /> Save Budget Approval</button>
            <button type="button" disabled={campaign.paid_ad_plan?.status !== 'approved' || Boolean(busy)} onClick={stagePaidMetaAd} className="btn-primary !py-2 text-xs">
              Stage PAUSED Meta Ads Campaign
            </button>
            {campaign.paid_ad_plan?.status && <span className="badge bg-sand">Ad Plan Status: {campaign.paid_ad_plan.status}</span>}
          </div>
        </form>
      </div>
    </div>
  );
}
