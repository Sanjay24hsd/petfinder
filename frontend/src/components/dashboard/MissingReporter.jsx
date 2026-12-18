import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Crosshair, Eye, PartyPopper, QrCode, Sparkles } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../lib/auth';
import { Empty, Field, PhotoInput, Spinner } from '../Common';
import OneClickInstagram from '../OneClickInstagram';
import { MapPicker } from '../Map';
import { analyzePhotos, assertPets, generateMissingPostAI } from '../../lib/ai';
import {
  confirmAndPublishMissingPost,
  createMissingDraft,
  isMigrationRequiredError,
  markPostReunitedFull,
  MIGRATION_HINT,
} from '../../lib/petnovaApi';
import { compressImage, fmtDate, getPosition, placeholderImg, uploadPhotos } from '../../lib/util';

const nowLocal = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);

export function ReportMissingSection({ pets, preselectedPetId, onPublished }) {
  const { user, profile } = useAuth();
  const [petId, setPetId] = useState(preselectedPetId || pets?.[0]?.id || '');
  const [pos, setPos] = useState(null);
  const [extraFiles, setExtraFiles] = useState([]);
  const [f, setF] = useState({
    last_seen_location: '',
    city: 'Bengaluru',
    last_seen_at: nowLocal(),
    description: '',
    contact_preference: 'in_app_message',
    additional_info: '',
    allow_social_promotion: true,
    share_contact_in_campaigns: false,
  });
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [preview, setPreview] = useState(null);
  const [editPost, setEditPost] = useState({ title: '', caption: '', hashtags: '' });
  const [publishedInfo, setPublishedInfo] = useState(null);

  useEffect(() => {
    if (preselectedPetId) setPetId(preselectedPetId);
    else if (!petId && pets?.length) setPetId(pets[0].id);
  }, [preselectedPetId, pets, petId]);

  if (!pets) return <Spinner />;
  if (pets.length === 0) return <Empty>Please register a pet in &ldquo;Add New Pet&rdquo; first.</Empty>;

  const selectedPet = pets.find((p) => p.id === petId) || pets[0];

  async function generateDraft(e) {
    e.preventDefault();
    setErr('');
    setPublishedInfo(null);
    try {
      let photoUrls = (selectedPet.photos || []).map((p) => p.photo_url).filter(Boolean);
      if (!photoUrls.length && selectedPet.photo_url) photoUrls = [selectedPet.photo_url];

      let preparedExtra = [];
      if (extraFiles.length) {
        setBusy('Verifying & uploading additional missing-pet photos…');
        preparedExtra = await Promise.all(extraFiles.map((x) => compressImage(x)));
        const ai = await analyzePhotos(preparedExtra);
        assertPets(ai, selectedPet.species);
        const uploaded = await uploadPhotos(preparedExtra, user.id, 'lost');
        photoUrls = [...uploaded, ...photoUrls];
      }

      const qrCode = selectedPet.qr?.code || '';
      const qrIdentifyUrl = qrCode
        ? `${window.location.origin}/pet/identify/${qrCode}`
        : `${window.location.origin}/pets`;

      setBusy('Generating AI missing-pet announcement preview…');
      const aiPost = await generateMissingPostAI({
        pet: selectedPet,
        missingReport: {
          last_seen_location: f.last_seen_location,
          city: f.city || 'Bengaluru',
          last_seen_at: new Date(f.last_seen_at).toISOString(),
          description: f.description,
        },
        qrIdentifyUrl,
        files: preparedExtra,
      });

      setBusy('Saving confirmation-gated draft…');
      const draft = await createMissingDraft({
        pet: selectedPet,
        ownerId: user.id,
        lastSeenLocation: f.last_seen_location,
        city: f.city || 'Bengaluru',
        lat: pos?.[0] ?? null,
        lng: pos?.[1] ?? null,
        lastSeenAt: new Date(f.last_seen_at).toISOString(),
        description: f.description,
        contactPreference: f.contact_preference,
        additionalInfo: f.additional_info,
        photoUrls,
        aiGeneratedPost: aiPost,
      });

      setPreview({ draft, aiPost, photoUrls, qrCode, qrIdentifyUrl });
      setEditPost({
        title: aiPost.title || '',
        caption: aiPost.caption || '',
        hashtags: aiPost.hashtags || '',
      });
    } catch (x) {
      setErr(isMigrationRequiredError(x) ? MIGRATION_HINT : x.message);
    } finally {
      setBusy('');
    }
  }

  async function confirmPublish() {
    if (!preview) return;
    setErr('');
    setBusy('Publishing confirmed post to Community Feed…');
    try {
      const res = await confirmAndPublishMissingPost({
        draft: preview.draft,
        pet: selectedPet,
        ownerId: user.id,
        title: editPost.title,
        caption: editPost.caption,
        hashtags: editPost.hashtags,
        aiSummary: preview.aiPost.visual_summary,
        aiProvider: preview.aiPost.ai_provider,
        photoUrls: preview.photoUrls,
        qrCode: preview.qrCode,
        contactName: profile?.full_name,
        contactPhone: profile?.phone,
        allowSocialPromotion: f.allow_social_promotion,
        shareContactInCampaigns: f.share_contact_in_campaigns,
      });
      setPublishedInfo(res);
      setPreview(null);
      setExtraFiles([]);
      onPublished?.();
    } catch (x) {
      setErr(isMigrationRequiredError(x) ? MIGRATION_HINT : x.message);
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <span className="badge bg-red-100 text-red-700">Emergency Missing Pet Flow</span>
        <h1 className="mt-2 text-3xl font-extrabold">Report My Pet Missing</h1>
        <p className="mt-1 text-sm text-cocoa-soft">
          Generates a privacy-safe missing-pet announcement. Nothing is published until you preview and explicitly confirm.
        </p>
      </div>

      {publishedInfo && (
        <div className="flex items-start gap-3 rounded-3xl bg-green-100 p-5 text-green-900">
          <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0" />
          <div className="space-y-1 text-sm">
            <p className="font-extrabold">
              {publishedInfo.fallback_core
                ? 'Missing-pet report published to core Lost Reports, Map & AI Match alerts!'
                : 'Missing-pet post published to the Community Feed!'}
            </p>
            {publishedInfo.fallback_core && (
              <p className="text-xs text-green-800">
                Note: Your Supabase database is running core schema v2 without Migration 002, so the report was saved as a Lost Report ({publishedInfo.lost_report?.report_code}). Run <code>backend/supabase/migrations/002_migrate_petnova_features.sql</code> on your own Supabase project for full Instagram-style Community Feed posts.
              </p>
            )}
            <div className="flex flex-wrap gap-3 pt-1">
              {publishedInfo.post?.id ? (
                <Link to={`/feed?post=${publishedInfo.post.id}`} className="font-bold underline">View in Community Feed →</Link>
              ) : (
                <Link to="/feed" className="font-bold underline">View Community Feed →</Link>
              )}
              {publishedInfo.lost_report?.id && (
                <Link to={`/pets/lost/${publishedInfo.lost_report.id}`} className="font-bold underline">View Map &amp; Sightings →</Link>
              )}
            </div>
            {publishedInfo.lost_report?.id && (
              <div className="pt-3">
                <OneClickInstagram report={publishedInfo.lost_report} />
              </div>
            )}
          </div>
        </div>
      )}

      {!preview ? (
        <form onSubmit={generateDraft} className="card space-y-5">
          <div className="grid gap-4 md:grid-cols-3">
            <Field label="Select registered pet *">
              <select className="input" value={selectedPet.id} onChange={(e) => setPetId(e.target.value)}>
                {pets.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.license_no})</option>)}
              </select>
            </Field>
            <Field label="License / Pet ID"><input className="input font-mono" disabled value={selectedPet.license_no || ''} /></Field>
            <Field label="Pet name"><input className="input" disabled value={selectedPet.name || ''} /></Field>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <Field label="Last-seen location / landmark *">
              <input required className="input" value={f.last_seen_location} onChange={(e) => setF({ ...f, last_seen_location: e.target.value })} placeholder="e.g. Cubbon Park Gate 2" />
            </Field>
            <Field label="City *"><input required className="input" value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></Field>
            <Field label="Date & time last seen *">
              <input type="datetime-local" required max={nowLocal()} className="input" value={f.last_seen_at} onChange={(e) => setF({ ...f, last_seen_at: e.target.value })} />
            </Field>
          </div>

          <div className="space-y-2">
            <button type="button" className="btn-ghost !py-2 text-sm" onClick={() => getPosition().then(setPos).catch(() => setErr('Could not read GPS. Tap the map instead.'))}>
              <Crosshair className="h-4 w-4" /> {pos ? 'Last-seen pin set ✓' : 'Use current location'}
            </button>
            <MapPicker value={pos} onChange={setPos} height={220} />
          </div>

          <Field label="Additional description *">
            <textarea required rows={3} className="input" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="Collar details, temperament, direction seen…" />
          </Field>

          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Contact preference">
              <select className="input" value={f.contact_preference} onChange={(e) => setF({ ...f, contact_preference: e.target.value })}>
                <option value="in_app_message">In-app PetNova Messages (Private)</option>
                <option value="masked_relay">QR Scan &amp; Masked Relay</option>
                <option value="rescue_mediated">Verified Rescue Org Mediated</option>
              </select>
            </Field>
            <Field label="Additional information">
              <input className="input" value={f.additional_info} onChange={(e) => setF({ ...f, additional_info: e.target.value })} placeholder="Medical urgency, reward notice…" />
            </Field>
          </div>

          <div className="space-y-2 rounded-2xl bg-cream p-3 text-xs font-bold">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={f.allow_social_promotion} onChange={(e) => setF({ ...f, allow_social_promotion: e.target.checked })} />
              Allow PetFinder admins to generate AI rescue posters &amp; verified social media alerts
            </label>
            <label className="flex items-center gap-2 text-cocoa-soft">
              <input type="checkbox" checked={f.share_contact_in_campaigns} onChange={(e) => setF({ ...f, share_contact_in_campaigns: e.target.checked })} />
              Explicitly allow showing my phone number on approved rescue posters (otherwise sightings arrive privately in-app)
            </label>
          </div>

          <div className="space-y-3 rounded-2xl bg-cream p-4">
            <p className="text-sm font-extrabold">Registered Pet Photos Included ({selectedPet.photos?.length || 0})</p>
            {selectedPet.photos?.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {selectedPet.photos.map((ph, i) => <img key={ph.id || i} src={ph.photo_url} alt="" className="h-16 w-16 rounded-xl object-cover" />)}
              </div>
            )}
            <PhotoInput files={extraFiles} setFiles={setExtraFiles} max={4} />
          </div>

          {err && <p className="rounded-2xl bg-red-100 p-3 text-sm text-red-700">{err}</p>}
          <button className="btn-primary w-full" disabled={Boolean(busy)}>
            <Sparkles className="h-4 w-4" />
            {busy || 'REPORT MY PET MISSING – Generate AI Preview'}
          </button>
        </form>
      ) : (
        <div className="card space-y-5 border-2 border-nova/40">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-2xl font-extrabold"><Eye className="h-6 w-6 text-nova" /> Preview Before Publishing</h2>
            <span className="badge bg-sand">{preview.aiPost.gemini_configured ? `AI: ${preview.aiPost.ai_provider}` : 'Local Draft Template'}</span>
          </div>

          {preview.draft?._fallback_core && (
            <div className="flex items-start gap-2 rounded-2xl bg-amber-50 p-3 text-xs text-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Running in core database compatibility mode (Migration 002 is not applied on this Supabase database). Confirming will still publish your Lost Pet report, trigger AI matching, and alert nearby users.
              </span>
            </div>
          )}

          {preview.aiPost.warning && (
            <div className="flex items-start gap-2 rounded-2xl bg-amber-50 p-3 text-xs text-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{preview.aiPost.warning}</span>
            </div>
          )}

          <div className="rounded-2xl border border-red-200 bg-red-50 p-3 text-xs font-bold text-red-800">{preview.aiPost.warning_banner}</div>

          <div className="flex flex-wrap gap-2">
            {preview.photoUrls.map((u) => <img key={u} src={u} alt="" className="h-24 w-24 rounded-2xl object-cover" />)}
          </div>

          <div className="grid gap-2 rounded-2xl bg-cream p-3 text-xs sm:grid-cols-2">
            <p><b>Pet ID:</b> {selectedPet.license_no}</p>
            <p><b>Last seen:</b> {preview.draft.last_seen_location}, {preview.draft.city}</p>
            <p className="flex items-center gap-1 sm:col-span-2">
              <QrCode className="h-4 w-4 text-nova" />
              <b>QR Identification Link:</b> <span className="break-all font-mono">{preview.qrIdentifyUrl}</span>
            </p>
          </div>

          <Field label="Post Headline (editable)"><input className="input" value={editPost.title} onChange={(e) => setEditPost({ ...editPost, title: e.target.value })} /></Field>
          <Field label="Social-Media Caption (editable)"><textarea rows={6} className="input" value={editPost.caption} onChange={(e) => setEditPost({ ...editPost, caption: e.target.value })} /></Field>
          <Field label="Hashtags"><input className="input" value={editPost.hashtags} onChange={(e) => setEditPost({ ...editPost, hashtags: e.target.value })} /></Field>

          {err && <p className="rounded-2xl bg-red-100 p-3 text-sm text-red-700">{err}</p>}

          <div className="flex flex-wrap gap-3">
            <button type="button" onClick={confirmPublish} disabled={Boolean(busy)} className="btn-primary flex-1">
              <CheckCircle2 className="h-4 w-4" />
              {busy || 'Confirm & Publish to Community Feed'}
            </button>
            <button type="button" onClick={() => setPreview(null)} className="btn-ghost">Back to Edit Details</button>
          </div>
        </div>
      )}
    </div>
  );
}

export function MyMissingPostsSection({ posts, reload, onReportNew }) {
  if (!posts) return <Spinner />;

  async function markReunited(post) {
    if (!confirm('Confirm that your pet has been safely reunited? This updates your pet and community post to REUNITED.')) return;
    await markPostReunitedFull(post);
    reload();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-extrabold">My Missing Pet Posts</h1>
          <p className="text-sm text-cocoa-soft">Manage published missing-pet announcements and confirm reunions.</p>
        </div>
        <button type="button" onClick={onReportNew} className="btn-primary !px-5 !py-2.5 text-sm">+ Report Missing Pet</button>
      </div>

      {posts.length === 0 ? (
        <Empty>No missing-pet community posts yet.</Empty>
      ) : (
        <div className="space-y-4">
          {posts.map((p) => (
            <div key={p.id} className="card flex flex-wrap gap-4">
              <img src={p.photos?.[0] || placeholderImg} alt="" className="h-28 w-28 rounded-2xl object-cover" />
              <div className="flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`badge ${p.status === 'reunited' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-700'}`}>
                    {p.status === 'reunited' ? 'REUNITED' : 'MISSING'}
                  </span>
                  {p.license_no && <span className="font-mono text-xs font-bold text-cocoa-soft">{p.license_no}</span>}
                </div>
                <h2 className="text-lg font-extrabold">{p.title}</h2>
                <p className="text-xs text-cocoa-soft">{p.missing_location}, {p.city} · {fmtDate(p.published_at)}</p>
                <p className="line-clamp-2 text-sm text-cocoa-soft">{p.caption}</p>
                <div className="flex flex-wrap gap-3 pt-1 text-xs font-bold">
                  <Link
                    to={p._fallback_core && p.lost_report_id ? `/pets/lost/${p.lost_report_id}` : `/feed?post=${p.id}`}
                    className="text-nova hover:underline"
                  >
                    {p._fallback_core ? 'View Report Details' : 'View in Community Feed'}
                  </Link>
                  {p.status === 'missing' && (
                    <button type="button" onClick={() => markReunited(p)} className="inline-flex items-center gap-1 text-green-700 hover:underline">
                      <PartyPopper className="h-3.5 w-3.5" /> Confirm Reunited
                    </button>
                  )}
                </div>
                {p.lost_report_id && p.status !== 'reunited' && (
                  <div className="mt-3">
                    <OneClickInstagram
                      compact
                      report={{
                        id: p.lost_report_id,
                        report_code: p.report_code,
                        pet_name: p.pet_name || p.title,
                        species: p.species,
                        photos: p.photos,
                        allow_social_promotion: p.allow_social_promotion,
                      }}
                    />
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
