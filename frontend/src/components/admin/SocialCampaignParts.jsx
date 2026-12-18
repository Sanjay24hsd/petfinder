import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid,
} from 'recharts';
import {
  AlertTriangle, CheckCircle2, Clock, ExternalLink, Link2, PauseCircle,
  Play, RefreshCw, Send, ShieldCheck, Trash2, Unplug,
} from 'lucide-react';
import { Empty } from '../Common';
import { fmtDate, placeholderImg } from '../../lib/util';
import {
  approveCampaignAction,
  deleteDraftCampaignAction,
  invokeSocialEdge,
  pauseCampaignAction,
  rejectCampaignAction,
  saveSocialSettings,
  scheduleCampaignAction,
} from '../../lib/socialCampaignApi';

const STATUS_BADGE = {
  draft: 'bg-sand text-cocoa',
  pending_approval: 'bg-amber-100 text-amber-800',
  pending: 'bg-amber-100 text-amber-800',
  approved: 'bg-blue-100 text-blue-800',
  scheduled: 'bg-purple-100 text-purple-800',
  publishing: 'bg-amber-100 text-amber-800',
  published: 'bg-green-100 text-green-800',
  partially_published: 'bg-lime-100 text-lime-800',
  failed: 'bg-red-100 text-red-700',
  paused: 'bg-sand text-cocoa-soft',
  rejected: 'bg-red-100 text-red-700',
  connected: 'bg-green-100 text-green-800',
  disconnected: 'bg-sand text-cocoa-soft',
  pending_config: 'bg-amber-100 text-amber-800',
  error: 'bg-red-100 text-red-700',
};

export const campaignSubject = (c) => c?.campaign_type === 'success_story'
  ? (c?.reunion_story?.pet_name || c?.reunion_story?.species || 'Reunion Story')
  : (c?.lost_report?.pet_name || c?.lost_report?.species || 'Missing Pet');
export const campaignCity = (c) => (c?.campaign_type === 'success_story' ? c?.reunion_story?.city : c?.lost_report?.city) || '';
export const campaignImage = (c) => c?.poster_url || (c?.campaign_type === 'success_story' ? c?.reunion_story?.photo : c?.lost_report?.photos?.[0]) || placeholderImg;
export const campaignRef = (c) => c?.campaign_type === 'success_story' ? 'Success Story' : (c?.lost_report?.report_code || '');
export const campaignSourcePath = (c) => c?.campaign_type === 'success_story' ? `/stories#story-${c.reunion_story_id}` : `/pets/lost/${c.lost_pet_report_id}`;
export const campaignTypeBadge = (c) => (c?.campaign_type === 'success_story' ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700');

export function SocialDashboardTab({ campaigns, posts, analytics, history, onOpenCampaign, onGoGenerator }) {
  const published = posts.filter((p) => p.publishing_status === 'published').length;
  const pending = posts.filter((p) => ['draft', 'approved', 'scheduled'].includes(p.publishing_status)).length;
  const failed = posts.filter((p) => p.publishing_status === 'failed').length;
  const totals = analytics.reduce(
    (acc, a) => ({
      impressions: acc.impressions + (a.impressions || 0),
      reach: acc.reach + (a.reach || 0),
      engagement: acc.engagement + (a.likes || 0) + (a.comments || 0) + (a.shares || 0),
      clicks: acc.clicks + (a.clicks || 0),
    }),
    { impressions: 0, reach: 0, engagement: 0, clicks: 0 }
  );

  const byPlat = {};
  posts.forEach((p) => {
    if (!byPlat[p.platform]) byPlat[p.platform] = { platform: p.platform, published: 0, failed: 0, clicks: 0 };
    if (p.publishing_status === 'published') byPlat[p.platform].published += 1;
    if (p.publishing_status === 'failed') byPlat[p.platform].failed += 1;
  });
  analytics.forEach((a) => {
    if (!byPlat[a.platform]) byPlat[a.platform] = { platform: a.platform, published: 0, failed: 0, clicks: 0 };
    byPlat[a.platform].clicks += a.clicks || 0;
  });
  const chartData = Object.values(byPlat);

  const stats = [
    ['Total Campaigns', campaigns.length],
    ['Posts Published', published],
    ['Pending Posts', pending],
    ['Failed Posts', failed],
    ['Total Reach', totals.reach],
    ['Impressions', totals.impressions],
    ['Engagements', totals.engagement],
    ['Link Clicks', totals.clicks],
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-extrabold">Social Media Campaigns Overview</h2>
          <p className="text-sm text-cocoa-soft">Live campaign performance, API publish status, and tracked PetFinder rescue clicks.</p>
        </div>
        <button type="button" onClick={onGoGenerator} className="btn-primary !px-5 !py-2.5 text-sm">+ New AI Rescue Campaign</button>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {stats.map(([label, val]) => (
          <div key={label} className="card !p-4 text-center">
            <p className="text-3xl font-extrabold text-nova">{val}</p>
            <p className="text-xs font-bold text-cocoa-soft">{label}</p>
          </div>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="card space-y-3">
          <h3 className="font-extrabold">Posts &amp; Tracked Clicks by Platform</h3>
          {!chartData.length ? (
            <p className="text-sm text-cocoa-soft">Generate and publish campaigns to see platform charts.</p>
          ) : (
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="platform" />
                <YAxis allowDecimals={false} />
                <Tooltip />
                <Bar dataKey="published" name="Published" fill="#16A34A" radius={[6, 6, 0, 0]} />
                <Bar dataKey="clicks" name="Link Clicks" fill="#F97316" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>

        <div className="card space-y-3">
          <h3 className="font-extrabold">Recent Campaign Activity</h3>
          {!history.length ? (
            <p className="text-sm text-cocoa-soft">No campaign activity logged yet.</p>
          ) : (
            <div className="max-h-60 space-y-2 overflow-y-auto pr-1">
              {history.slice(0, 12).map((h) => (
                <div key={h.id} className="rounded-2xl bg-cream px-3 py-2 text-xs">
                  <span className="font-extrabold uppercase text-nova-dark">{h.action}</span> · {h.details}
                  <span className="block text-[11px] text-cocoa-soft">{fmtDate(h.created_at)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="space-y-3">
        <h3 className="text-xl font-extrabold">Recent Campaigns</h3>
        {!campaigns.length ? (
          <Empty>No rescue campaigns yet. Open AI Campaign Generator to create one from a lost-pet report.</Empty>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {campaigns.slice(0, 6).map((c) => (
              <div key={c.id} className="card flex gap-4 !p-4">
                <img src={campaignImage(c)} alt="" className="h-24 w-24 rounded-2xl object-cover" />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-xs font-bold">{c.campaign_code}</span>
                    <span className={`badge ${campaignTypeBadge(c)}`}>{c.campaign_type === 'success_story' ? 'Success Story' : 'Lost Alert'}</span>
                    <span className={`badge ${STATUS_BADGE[c.campaign_status] || 'bg-sand'}`}>{c.campaign_status}</span>
                    <span className={`badge ${STATUS_BADGE[c.approval_status] || 'bg-sand'}`}>approval: {c.approval_status}</span>
                  </div>
                  <p className="truncate font-extrabold">
                    {campaignSubject(c)} · {campaignCity(c)}
                  </p>
                  <p className="text-xs text-cocoa-soft">Platforms: {(c.selected_platforms || []).join(', ')}</p>
                  <button type="button" onClick={() => onOpenCampaign(c)} className="pt-1 text-xs font-bold text-nova hover:underline">
                    Open Preview, Editor &amp; Publish →
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function ConnectedAccountsTab({ accounts, settings, reload }) {
  const [form, setForm] = useState({
    platform: 'instagram',
    account_name: '@petnovasprp',
    account_id: '',
    page_id: '',
    public_profile_url: 'https://www.instagram.com/petnovasprp',
    access_token: '',
    is_default: true,
    default_hashtags: '#MissingPet #PetFinder #PetNova',
  });
  const [researchUrl, setResearchUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  async function saveAccount(e) {
    e.preventDefault();
    setBusy(true);
    setMsg('');
    setErr('');
    try {
      const res = await invokeSocialEdge({
        action: 'save_account',
        platform: form.platform,
        account_name: form.account_name,
        account_id: form.account_id,
        page_id: form.page_id || null,
        public_profile_url: form.public_profile_url || null,
        access_token: form.access_token || null,
        is_default: form.is_default,
        preferences: { default_hashtags: form.default_hashtags },
      });
      setForm((p) => ({ ...p, access_token: '' }));
      setMsg(
        res.error
          ? `Account saved with status "${res.account.connection_status}": ${res.error}`
          : `Authorized ${form.platform} account saved and verified (${res.account.connection_status}).`
      );
      reload();
    } catch (x) {
      setErr(x.message);
    } finally {
      setBusy(false);
    }
  }

  async function checkConn(id) {
    setMsg('');
    setErr('');
    try {
      const res = await invokeSocialEdge({ action: 'check_connection', account_id: id });
      setMsg(res.ok ? 'Connection verified with official platform API.' : `Check failed: ${res.error}`);
      reload();
    } catch (x) {
      setErr(x.message);
    }
  }

  async function disconnect(id) {
    if (!confirm('Disconnect this social account and wipe its stored API token?')) return;
    setMsg('');
    setErr('');
    try {
      await invokeSocialEdge({ action: 'disconnect_account', account_id: id });
      setMsg('Account disconnected and stored token removed.');
      reload();
    } catch (x) {
      setErr(x.message);
    }
  }

  async function addResearchProfile(e) {
    e.preventDefault();
    if (!researchUrl.trim()) return;
    const list = [...(settings?.research_profiles || []), { url: researchUrl.trim(), added_at: new Date().toISOString() }];
    await saveSocialSettings({ research_profiles: list });
    setResearchUrl('');
    setMsg('Saved public rescue profile URL as outreach/research reference only (no publishing permission claimed).');
    reload();
  }

  return (
    <div className="space-y-6">
      <div className="card space-y-4">
        <div className="flex items-start gap-2 rounded-2xl bg-amber-50 p-3 text-xs text-amber-900">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-green-700" />
          <span>
            <b>Security Policy:</b> API tokens are sent only to the authenticated Admin <code>social-campaign</code> Edge Function and encrypted server-side. Tokens are never returned to the browser. Public Instagram profile URLs are outreach references only and never grant publishing rights.
          </span>
        </div>

        <h2 className="text-xl font-extrabold">Connect Authorized Official Account</h2>
        <form onSubmit={saveAccount} className="grid gap-4 md:grid-cols-2">
          <label>
            <span className="label">Platform</span>
            <select className="input" value={form.platform} onChange={(e) => setForm({ ...form, platform: e.target.value })}>
              <option value="instagram">Instagram Professional (Business / Creator Graph API)</option>
              <option value="facebook">Facebook Page (Meta Graph API)</option>
              <option value="telegram">Telegram Channel / Bot (Bot API)</option>
              <option value="x">X / Twitter (API v2 OAuth2)</option>
              <option value="whatsapp">WhatsApp Business Cloud API</option>
              <option value="meta_ads">Meta Ads Account (Marketing API)</option>
            </select>
          </label>
          <label>
            <span className="label">Account / Page Display Name *</span>
            <input required className="input" placeholder="e.g. PetFinder Bengaluru Rescue" value={form.account_name} onChange={(e) => setForm({ ...form, account_name: e.target.value })} />
          </label>
          <label>
            <span className="label">
              {form.platform === 'instagram' ? 'IG User / Business ID *' : form.platform === 'telegram' ? 'Telegram Chat / Channel ID *' : form.platform === 'meta_ads' ? 'Meta Ad Account ID *' : 'Account / Page ID *'}
            </span>
            <input required className="input font-mono text-sm" placeholder={form.platform === 'instagram' ? '178414...' : 'account_or_channel_id'} value={form.account_id} onChange={(e) => setForm({ ...form, account_id: e.target.value })} />
          </label>
          <label>
            <span className="label">Linked Facebook Page ID (for Meta IG Graph)</span>
            <input className="input font-mono text-sm" placeholder="Optional Page ID" value={form.page_id} onChange={(e) => setForm({ ...form, page_id: e.target.value })} />
          </label>
          <label>
            <span className="label">Official API Access Token / Bot Token</span>
            <input type="password" className="input font-mono text-sm" placeholder="Encrypted server-side; leave blank to stage config" value={form.access_token} onChange={(e) => setForm({ ...form, access_token: e.target.value })} />
          </label>
          <label>
            <span className="label">Default Campaign Hashtags</span>
            <input className="input" value={form.default_hashtags} onChange={(e) => setForm({ ...form, default_hashtags: e.target.value })} />
          </label>
          <label className="md:col-span-2">
            <span className="label">Public Instagram / Social Profile URL (reference link only)</span>
            <input type="url" className="input" placeholder="https://www.instagram.com/petnovasprp" value={form.public_profile_url} onChange={(e) => setForm({ ...form, public_profile_url: e.target.value })} />
          </label>
          <label className="flex items-center gap-2 text-sm font-bold md:col-span-2">
            <input type="checkbox" checked={form.is_default} onChange={(e) => setForm({ ...form, is_default: e.target.checked })} />
            Select as default authorized publishing account for this platform
          </label>
          <div className="md:col-span-2">
            <button type="submit" disabled={busy} className="btn-primary">
              <Link2 className="h-4 w-4" /> {busy ? 'Verifying & Encrypting…' : 'Verify & Save Account'}
            </button>
          </div>
        </form>
        {msg && <p className="rounded-2xl bg-green-50 p-3 text-sm text-green-900">{msg}</p>}
        {err && <p className="rounded-2xl bg-red-100 p-3 text-sm text-red-700">{err}</p>}
      </div>

      <div className="card space-y-4">
        <h2 className="text-xl font-extrabold">Connected &amp; Configured Accounts ({accounts.length})</h2>
        {!accounts.length ? (
          <p className="text-sm text-cocoa-soft">No social media accounts configured yet. If API credentials are unavailable, PetFinder still produces full ready-to-publish posters and captions for manual posting.</p>
        ) : (
          <div className="space-y-3">
            {accounts.map((a) => (
              <div key={a.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-cream p-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-extrabold uppercase">{a.platform}</span>
                    <span className="font-bold">{a.account_name}</span>
                    <span className={`badge ${STATUS_BADGE[a.connection_status] || 'bg-sand'}`}>{a.connection_status}</span>
                    {a.is_default && <span className="badge bg-nova/15 text-nova-dark">Default</span>}
                  </div>
                  <p className="font-mono text-xs text-cocoa-soft">ID: {a.account_id} · Token: {a.token_hint || 'Not stored'}</p>
                  {a.last_error && <p className="text-xs text-red-700">{a.last_error}</p>}
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => checkConn(a.id)} className="btn-ghost !px-3 !py-1.5 text-xs">
                    <RefreshCw className="h-3.5 w-3.5" /> Check Status
                  </button>
                  <button type="button" onClick={() => disconnect(a.id)} className="btn-ghost !border-red-200 !px-3 !py-1.5 text-xs !text-red-700">
                    <Unplug className="h-3.5 w-3.5" /> Disconnect
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card space-y-3">
        <h2 className="text-xl font-extrabold">Public Instagram Rescue-Page Research Reference</h2>
        <p className="text-xs text-cocoa-soft">
          Enter a public Instagram rescue-page URL as an outreach/research bookmark. Does not scrape private data or grant publishing access.
        </p>
        <form onSubmit={addResearchProfile} className="flex flex-wrap gap-2">
          <input type="url" className="input flex-1" placeholder="https://www.instagram.com/bengalururescueexample/" value={researchUrl} onChange={(e) => setResearchUrl(e.target.value)} />
          <button type="submit" className="btn-ghost">Add Research Reference</button>
        </form>
        {(settings?.research_profiles || []).length > 0 && (
          <div className="flex flex-wrap gap-2 pt-2">
            {settings.research_profiles.map((rp, i) => (
              <a key={i} href={rp.url} target="_blank" rel="noreferrer" className="badge inline-flex items-center gap-1 bg-sand text-cocoa hover:text-nova">
                <ExternalLink className="h-3 w-3" /> {rp.url}
              </a>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function CampaignApprovalTab({ campaigns, adminId, reload, onInspect }) {
  const queue = campaigns.filter((c) => c.approval_status === 'pending' || c.campaign_status === 'pending_approval' || c.campaign_status === 'draft');
  return (
    <div className="space-y-4">
      <h2 className="text-2xl font-extrabold">Campaign Approval Queue ({queue.length})</h2>
      <p className="text-sm text-cocoa-soft">Verify factual accuracy against the original lost-pet report and confirm privacy rules before any API publish runs.</p>
      {!queue.length ? (
        <Empty>No campaigns waiting for admin approval.</Empty>
      ) : (
        queue.map((c) => (
          <div key={c.id} className="card flex flex-wrap gap-4">
            <img src={campaignImage(c)} alt="" className="h-32 w-32 rounded-2xl object-cover" />
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-xs font-bold">{c.campaign_code}</span>
                <span className={`badge ${STATUS_BADGE[c.approval_status]}`}>{c.approval_status}</span>
                <span className="text-xs text-cocoa-soft">{campaignRef(c)} · Contact included: {c.include_owner_contact ? 'Consented' : 'Hidden'}</span>
              </div>
              <p className="font-extrabold">{campaignSubject(c)} — {campaignCity(c)}</p>
              <p className="line-clamp-3 whitespace-pre-line text-xs text-cocoa-soft">{c.instagram_caption}</p>
              <div className="flex flex-wrap gap-2 pt-1">
                <button type="button" onClick={async () => { await approveCampaignAction(c.id, adminId); reload(); }} className="btn-primary !px-4 !py-2 text-xs">
                  <CheckCircle2 className="h-4 w-4" /> Approve Campaign
                </button>
                <button type="button" onClick={() => onInspect(c)} className="btn-ghost !px-4 !py-2 text-xs">Preview &amp; Edit</button>
                <button type="button" onClick={async () => { await rejectCampaignAction(c.id, adminId, 'Returned for edits'); reload(); }} className="btn-ghost !px-4 !py-2 text-xs">Return / Pause</button>
                <button type="button" onClick={async () => { if (confirm('Delete this draft campaign?')) { await deleteDraftCampaignAction(c.id, adminId); reload(); } }} className="btn-ghost !border-red-200 !px-4 !py-2 text-xs !text-red-700">
                  <Trash2 className="h-3.5 w-3.5" /> Delete Draft
                </button>
              </div>
            </div>
          </div>
        ))
      )}
    </div>
  );
}

export function CampaignSchedulerTab({ campaigns, posts, adminId, reload }) {
  const [dtByCamp, setDtByCamp] = useState({});
  const [busyMsg, setBusyMsg] = useState('');
  const approvedOrSched = campaigns.filter((c) => c.approval_status === 'approved');

  async function processDueNow() {
    setBusyMsg('Processing due scheduled posts…');
    try {
      const res = await invokeSocialEdge({ action: 'run_scheduled' });
      setBusyMsg(`Processed ${res.processed} scheduled post(s).`);
      reload();
    } catch (x) {
      setBusyMsg(x.message);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-extrabold">Campaign Scheduler</h2>
          <p className="text-sm text-cocoa-soft">Schedule approved campaigns, pause upcoming posts, or run due scheduled posts immediately.</p>
        </div>
        <button type="button" onClick={processDueNow} className="btn-ghost !py-2 text-sm">
          <Play className="h-4 w-4" /> Run Due Scheduled Posts
        </button>
      </div>
      {busyMsg && <p className="rounded-2xl bg-sand p-3 text-sm">{busyMsg}</p>}
      {!approvedOrSched.length ? (
        <Empty>No approved campaigns ready for scheduling yet.</Empty>
      ) : (
        approvedOrSched.map((c) => {
          const campPosts = posts.filter((p) => p.campaign_id === c.id);
          return (
            <div key={c.id} className="card space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <span className="font-mono text-xs font-bold">{c.campaign_code}</span>{' '}
                  <span className={`badge ${STATUS_BADGE[c.campaign_status]}`}>{c.campaign_status}</span>
                  <p className="font-extrabold">{campaignSubject(c)} ({campaignRef(c)})</p>
                  {c.scheduled_for && <p className="text-xs text-cocoa-soft">Scheduled: {fmtDate(c.scheduled_for)}</p>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="datetime-local"
                    className="input !w-auto !py-2 text-xs"
                    value={dtByCamp[c.id] || ''}
                    onChange={(e) => setDtByCamp((p) => ({ ...p, [c.id]: e.target.value }))}
                  />
                  <button
                    type="button"
                    disabled={!dtByCamp[c.id]}
                    onClick={async () => { await scheduleCampaignAction(c.id, new Date(dtByCamp[c.id]).toISOString(), adminId); reload(); }}
                    className="btn-primary !px-4 !py-2 text-xs"
                  >
                    <Clock className="h-3.5 w-3.5" /> Schedule
                  </button>
                  <button type="button" onClick={async () => { await pauseCampaignAction(c.id, adminId); reload(); }} className="btn-ghost !px-4 !py-2 text-xs">
                    <PauseCircle className="h-3.5 w-3.5" /> Pause
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {campPosts.map((p) => (
                  <span key={p.id} className={`badge ${STATUS_BADGE[p.publishing_status]}`}>
                    {p.platform}: {p.publishing_status}
                  </span>
                ))}
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}

export function CampaignHistoryTab({ campaigns, posts, adminId, reload, onInspect }) {
  const [q, setQ] = useState('');
  const filtered = campaigns.filter((c) =>
    `${c.campaign_code} ${campaignRef(c)} ${campaignSubject(c)} ${campaignCity(c)} ${c.campaign_type || ''}`.toLowerCase().includes(q.toLowerCase())
  );
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-2xl font-extrabold">Campaign History ({filtered.length})</h2>
        <input className="input max-w-xs !py-2 text-sm" placeholder="Filter by campaign, report, pet, city…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {!filtered.length ? (
        <Empty>No matching campaigns.</Empty>
      ) : (
        <div className="card overflow-x-auto !p-2">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="text-cocoa-soft">
                <th className="p-3">Campaign</th>
                <th>Source</th>
                <th>Pet / Story</th>
                <th>Approval</th>
                <th>Status</th>
                <th>Published Links</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((c) => {
                const cPosts = posts.filter((p) => p.campaign_id === c.id);
                return (
                  <tr key={c.id} className="border-t border-cocoa/10">
                    <td className="p-3 font-mono text-xs font-bold">{c.campaign_code}</td>
                    <td>
                      <Link to={campaignSourcePath(c)} className="font-bold text-nova hover:underline">
                        {campaignRef(c)}
                      </Link>
                    </td>
                    <td>{campaignSubject(c)}</td>
                    <td><span className={`badge ${STATUS_BADGE[c.approval_status]}`}>{c.approval_status}</span></td>
                    <td><span className={`badge ${STATUS_BADGE[c.campaign_status]}`}>{c.campaign_status}</span></td>
                    <td className="space-x-1 text-xs">
                      {cPosts.filter((p) => p.published_url).map((p) => (
                        <a key={p.id} href={p.published_url} target="_blank" rel="noreferrer" className="font-bold text-nova underline">
                          {p.platform}
                        </a>
                      ))}
                    </td>
                    <td className="space-x-2 whitespace-nowrap text-xs font-bold">
                      <button type="button" onClick={() => onInspect(c)} className="text-nova hover:underline">Open / Analytics</button>
                      {c.campaign_status === 'draft' || c.approval_status === 'pending' ? (
                        <button type="button" onClick={async () => { if (confirm('Delete draft?')) { await deleteDraftCampaignAction(c.id, adminId); reload(); } }} className="text-red-600 hover:underline">Delete</button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function CampaignAnalyticsTab({ campaigns, analytics, rescueOrgs, reload }) {
  const [busyId, setBusyId] = useState(null);
  const [status, setStatus] = useState('');

  async function sync(cid) {
    setBusyId(cid);
    setStatus('');
    try {
      const res = await invokeSocialEdge({ action: 'sync_analytics', campaign_id: cid });
      setStatus(`Insights sync finished (${res.synced?.length || 0} platform(s) checked).`);
      reload();
    } catch (x) {
      setStatus(x.message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-extrabold">Campaign Analytics &amp; AI Outreach Intelligence</h2>
        <p className="text-sm text-cocoa-soft">Real tracked clicks on <code>/c/:slug</code> links combined with official Instagram/Facebook insights where connected.</p>
      </div>
      {status && <p className="rounded-2xl bg-sand p-3 text-sm">{status}</p>}

      {!campaigns.length ? (
        <Empty>No campaigns to analyze yet.</Empty>
      ) : (
        campaigns.map((c) => {
          const rows = analytics.filter((a) => a.campaign_id === c.id);
          const intel = c.ai_intelligence || {};
          return (
            <div key={c.id} className="card space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-mono text-xs font-bold">{c.campaign_code}</span> ·{' '}
                  <b>{campaignSubject(c)}</b> ({campaignCity(c)})
                  <p className="text-xs text-cocoa-soft">Tracking link: <code>{window.location.origin}/c/{c.tracking_slug}</code></p>
                </div>
                <button type="button" onClick={() => sync(c.id)} disabled={busyId === c.id} className="btn-ghost !px-4 !py-2 text-xs">
                  <RefreshCw className="h-3.5 w-3.5" /> {busyId === c.id ? 'Syncing…' : 'Sync Official API Insights'}
                </button>
              </div>

              {rows.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead><tr className="text-cocoa-soft"><th className="p-2">Platform</th><th>Impressions</th><th>Reach</th><th>Likes</th><th>Comments</th><th>Shares</th><th>Link Clicks</th></tr></thead>
                    <tbody>
                      {rows.map((a) => (
                        <tr key={a.id} className="border-t border-cocoa/10">
                          <td className="p-2 font-bold uppercase">{a.platform}</td>
                          <td>{a.impressions}</td><td>{a.reach}</td><td>{a.likes}</td><td>{a.comments}</td><td>{a.shares}</td>
                          <td className="font-extrabold text-nova">{a.clicks}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-xs text-cocoa-soft">No clicks or API insights recorded yet.</p>
              )}

              {(intel.recommended_posting_times?.length || intel.outreach_message) && (
                <div className="grid gap-3 rounded-2xl bg-cream p-3 text-xs md:grid-cols-2">
                  <div>
                    <p className="font-extrabold">AI Posting Time &amp; Community Suggestions</p>
                    <ul className="mt-1 list-disc pl-4 text-cocoa-soft">
                      {(intel.recommended_posting_times || []).map((t, i) => <li key={i}>{t}</li>)}
                      {(intel.suggested_communities || []).map((t, i) => <li key={`c${i}`}>{t}</li>)}
                    </ul>
                  </div>
                  <div>
                    <p className="font-extrabold">Authorized Rescue Outreach Message (No Auto-Spam)</p>
                    <p className="mt-1 text-cocoa-soft">{intel.outreach_message}</p>
                    {rescueOrgs.length > 0 && (
                      <p className="mt-1 font-bold">Verified local NGOs: {rescueOrgs.slice(0, 3).map((o) => o.name).join(', ')}</p>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })
      )}
    </div>
  );
}

export function SocialSettingsTab({ settings, reload }) {
  const [f, setF] = useState({
    app_name: settings?.app_name || 'PetFinder',
    brand_tagline: settings?.brand_tagline || 'Every Paw Deserves to Find Its Way Home',
    website_url: settings?.website_url || window.location.origin,
    android_app_url: settings?.android_app_url || '',
    ios_app_url: settings?.ios_app_url || '',
    default_cta: settings?.default_cta || 'Help Find This Missing Pet – Report a Sighting on PetFinder',
    success_story_cta: settings?.success_story_cta || 'Reuniting Pets with Families – Join PetFinder',
    auto_generate_draft: settings?.auto_generate_draft !== false,
    require_admin_approval: settings?.require_admin_approval !== false,
    allow_owner_one_click_instagram: settings?.allow_owner_one_click_instagram !== false,
    auto_post_success_stories_to_instagram: settings?.auto_post_success_stories_to_instagram === true,
    require_paid_ad_approval: settings?.require_paid_ad_approval !== false,
  });
  const [msg, setMsg] = useState('');

  async function save(e) {
    e.preventDefault();
    await saveSocialSettings(f);
    setMsg('Social Media & PetFinder branding settings saved.');
    reload();
  }

  return (
    <form onSubmit={save} className="card space-y-4">
      <h2 className="text-2xl font-extrabold">Social Media &amp; App Promotion Settings</h2>
      <div className="grid gap-4 md:grid-cols-2">
        <label><span className="label">Application Name</span><input className="input" value={f.app_name} onChange={(e) => setF({ ...f, app_name: e.target.value })} /></label>
        <label><span className="label">Brand Tagline</span><input className="input" value={f.brand_tagline} onChange={(e) => setF({ ...f, brand_tagline: e.target.value })} /></label>
        <label><span className="label">Website Link</span><input className="input" value={f.website_url} onChange={(e) => setF({ ...f, website_url: e.target.value })} /></label>
        <label><span className="label">Default Campaign CTA</span><input className="input" value={f.default_cta} onChange={(e) => setF({ ...f, default_cta: e.target.value })} /></label>
        <label><span className="label">Success Story CTA</span><input className="input" value={f.success_story_cta} onChange={(e) => setF({ ...f, success_story_cta: e.target.value })} /></label>
        <label><span className="label">Android App Link (optional)</span><input className="input" placeholder="https://play.google.com/store/apps/..." value={f.android_app_url} onChange={(e) => setF({ ...f, android_app_url: e.target.value })} /></label>
        <label><span className="label">iOS App Link (optional)</span><input className="input" placeholder="https://apps.apple.com/app/..." value={f.ios_app_url} onChange={(e) => setF({ ...f, ios_app_url: e.target.value })} /></label>
      </div>
      <div className="space-y-2 text-sm font-bold">
        <label className="flex items-center gap-2"><input type="checkbox" checked={f.require_admin_approval} onChange={(e) => setF({ ...f, require_admin_approval: e.target.checked })} /> Require explicit admin approval before publishing scheduled/multi-platform admin posts</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={f.allow_owner_one_click_instagram} onChange={(e) => setF({ ...f, allow_owner_one_click_instagram: e.target.checked })} /> Allow verified lost-report owners to 1-click post to connected @petnovasprp Instagram account</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={f.auto_post_success_stories_to_instagram} onChange={(e) => setF({ ...f, auto_post_success_stories_to_instagram: e.target.checked })} /> Automatically prepare &amp; publish consented, approved reunion stories to @petnovasprp (when off, they queue for 1-click admin approval)</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={f.require_paid_ad_approval} onChange={(e) => setF({ ...f, require_paid_ad_approval: e.target.checked })} /> Require explicit admin budget/audience/duration approval before paid Meta Ads</label>
      </div>
      {msg && <p className="rounded-2xl bg-green-50 p-3 text-sm text-green-900">{msg}</p>}
      <button type="submit" className="btn-primary">Save Settings</button>
    </form>
  );
}
