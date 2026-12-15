import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle, Camera, CheckCircle2, Eye, Loader2, MapPin, RotateCcw,
  ScanFace, ShieldCheck, Sparkles, SwitchCamera, Upload, X,
} from 'lucide-react';
import { Field, Section } from '../components/Common';
import { MapPicker } from '../components/Map';
import { useAuth } from '../lib/auth';
import { identifyPet } from '../lib/ai';
import { submitFoundPetReportFull } from '../lib/petnovaApi';
import { compressImage, fmtDate, getPosition, placeholderImg, SPECIES, uploadPhotos } from '../lib/util';

const CATEGORY_STYLE = {
  'Very high visual similarity': 'bg-green-100 text-green-800',
  'High visual similarity': 'bg-lime-100 text-lime-800',
  'Potential match': 'bg-amber-100 text-amber-800',
};

const nowLocal = () => {
  const d = new Date(Date.now() - new Date().getTimezoneOffset() * 60000);
  return d.toISOString().slice(0, 16);
};

export default function IdentifyPet() {
  const { user } = useAuth();
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const previewRef = useRef(null);

  const [facing, setFacing] = useState('environment');
  const [cameraOn, setCameraOn] = useState(false);
  const [camErr, setCamErr] = useState('');
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState('');
  const [speciesHint, setSpeciesHint] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [result, setResult] = useState(null);
  const [err, setErr] = useState('');
  const [detail, setDetail] = useState(null);

  const [showReport, setShowReport] = useState(false);
  const [stage, setStage] = useState('form');
  const [pos, setPos] = useState(null);
  const [agreed, setAgreed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(null);
  const [form, setForm] = useState({
    species: 'Dog', breed_guess: '', color_description: '',
    found_location: '', city: 'Bengaluru', found_at: nowLocal(),
    description: '', notes: '', contact_preference: 'in_app_message',
    finder_name: '', finder_phone: '',
  });

  function stopCamera() {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCameraOn(false);
  }

  async function startCamera(mode = facing) {
    stopCamera();
    setCamErr('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setCamErr('Camera access is not supported in this browser. Upload a photo instead.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: mode } } });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setFacing(mode);
      setCameraOn(true);
    } catch (e) {
      const name = e?.name;
      setCamErr(
        name === 'NotAllowedError'
          ? 'Camera permission was denied. Allow camera access in your browser settings, or upload a photo instead.'
          : name === 'NotFoundError'
            ? 'No camera was found on this device. You can upload a photo instead.'
            : 'The camera could not be opened. Try switching cameras or upload a photo instead.'
      );
    }
  }

  function acceptFile(next) {
    if (!next || !next.type?.startsWith('image/')) {
      setCamErr('Please choose an image file (JPG, PNG or WEBP).');
      return;
    }
    if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    const url = URL.createObjectURL(next);
    previewRef.current = url;
    setFile(next);
    setPreview(url);
    setResult(null);
    setSubmitted(null);
    setShowReport(false);
    setStage('form');
    setErr('');
    setCamErr('');
    stopCamera();
  }

  function capture() {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video?.videoWidth || !canvas) {
      setCamErr('The camera is still starting. Please try again in a moment.');
      return;
    }
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (!blob) { setCamErr('Could not capture this frame. Please try again.'); return; }
      acceptFile(new File([blob], `pet-capture-${Date.now()}.jpg`, { type: 'image/jpeg' }));
    }, 'image/jpeg', 0.92);
  }

  useEffect(() => {
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    };
  }, []);

  async function analyze() {
    if (!file) return;
    setBusy(true);
    setErr('');
    setProgress(10);
    const timer = setInterval(() => setProgress((p) => Math.min(p + 6, 88)), 350);
    try {
      const small = await compressImage(file, 1280, 0.85);
      const res = await identifyPet(small, speciesHint || null);
      const detected = res.detected_species || speciesHint || 'Dog';
      setResult(res);
      setForm((f) => ({
        ...f,
        species: SPECIES.includes(detected) ? detected : f.species,
        color_description: f.color_description || res.matches?.[0]?.color || '',
      }));
      setProgress(100);
    } catch (e) {
      setErr(e?.message || 'AI analysis failed. Please try another photo.');
      setProgress(0);
    } finally {
      clearInterval(timer);
      setBusy(false);
    }
  }

  async function locate() {
    try {
      const coords = await getPosition();
      setPos(coords);
      setForm((f) => ({
        ...f,
        found_location: f.found_location || `${coords[0].toFixed(4)}, ${coords[1].toFixed(4)}`,
      }));
    } catch {
      setErr('Could not read GPS. Please type a public landmark instead.');
    }
  }

  async function submitReport() {
    if (!user || !result || !form.found_location.trim() || !form.finder_name.trim() || !form.finder_phone.trim() || !agreed) return;
    setSubmitting(true);
    setErr('');
    try {
      const small = await compressImage(file, 1280, 0.85);
      const photoUrls = await uploadPhotos([small], user.id, 'camera-found');
      const top = result.matches?.[0] || null;
      const res = await submitFoundPetReportFull({
        finderId: user.id,
        submissionMethod: result.migrationAvailable === false ? 'community_form' : 'camera_capture',
        petId: top?.pet_id || null,
        species: form.species,
        breedGuess: form.breed_guess,
        colorDescription: form.color_description || top?.color || '',
        foundLocation: form.found_location,
        city: form.city,
        lat: pos?.[0] ?? null,
        lng: pos?.[1] ?? null,
        foundAt: form.found_at ? new Date(form.found_at).toISOString() : new Date().toISOString(),
        description: [form.description, form.notes].filter(Boolean).join('\n\n'),
        contactPreference: form.contact_preference,
        finderName: form.finder_name,
        finderPhone: form.finder_phone,
        photoUrls,
        embedding: result.embedding,
        aiAnalysis: {
          camera_identification: {
            provider: result.provider,
            detected_species: result.detected_species,
            model: 'CLIP ViT-B/32',
            min_similarity: 0.5,
            matches: result.matches,
          },
        },
        cameraMatches: result.matches,
      });
      setSubmitted(res);
      setStage('done');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      setErr(e?.message || 'Could not submit the found-pet report. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  const matches = result?.matches || [];

  return (
    <>
      <section className="bg-gradient-to-b from-sand to-cream">
        <div className="mx-auto max-w-6xl px-4 py-12 md:py-16">
          <span className="badge bg-nova/15 text-nova-dark"><Sparkles className="mr-1 inline h-4 w-4" />AI camera identification</span>
          <h1 className="mt-4 text-4xl font-extrabold leading-tight md:text-5xl">Identify a Pet Using AI Camera</h1>
          <p className="mt-4 max-w-3xl text-lg text-cocoa-soft">
            Open your camera or upload a photo. PetNova compares the image with public, privacy-safe pet profiles and lost reports using CLIP visual embeddings.
          </p>
          <p className="mt-3 flex items-start gap-2 text-sm text-cocoa-soft">
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-green-700" />
            Guests can identify a pet. Owner phone numbers, emails and home addresses are never shown. A visual score is a lead, not proof of identity.
          </p>
        </div>
      </section>

      <Section title="1. Capture or upload a pet photo" subtitle="Use the rear camera for a clear view, or choose an existing image.">
        <div className="card space-y-5">
          <div className="grid gap-5 lg:grid-cols-2">
            <div className="pn-scan-reticle relative aspect-[4/3] w-full">
              <video ref={videoRef} playsInline muted className={`h-full w-full rounded-3xl object-cover ${cameraOn ? '' : 'hidden'}`} />
              <canvas ref={canvasRef} className="hidden" />
              {!cameraOn && !preview && (
                <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-sand">
                  <Camera className="h-12 w-12 text-nova" />
                  <p className="font-bold">Camera preview</p>
                  <p className="text-xs opacity-70">Tap “Open Camera” to start</p>
                </div>
              )}
              {preview && !cameraOn && <img src={preview} alt="Captured pet" className="h-full w-full rounded-3xl object-cover" />}
            </div>

            <div className="space-y-4">
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => startCamera(facing)} className="btn-primary !py-2 text-sm"><Camera className="h-4 w-4" />Open Camera</button>
                {cameraOn && (
                  <>
                    <button type="button" onClick={capture} className="btn !bg-green-600 !py-2 text-sm text-white"><ScanFace className="h-4 w-4" />Capture Photo</button>
                    <button type="button" onClick={() => startCamera(facing === 'environment' ? 'user' : 'environment')} className="btn-ghost !py-2 text-sm"><SwitchCamera className="h-4 w-4" />Switch Camera</button>
                    <button type="button" onClick={stopCamera} className="btn-ghost !py-2 text-sm"><X className="h-4 w-4" />Close</button>
                  </>
                )}
                <label className="btn-ghost !py-2 text-sm">
                  <Upload className="h-4 w-4" />Upload Image
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => e.target.files?.[0] && acceptFile(e.target.files[0])} />
                </label>
              </div>

              {camErr && <p className="rounded-2xl bg-amber-100 p-3 text-sm text-amber-900">{camErr}</p>}

              <Field label="Animal type (optional hint)" hint="The AI detects the species from the photo; this hint avoids comparing unrelated animals.">
                <select className="input" value={speciesHint} onChange={(e) => setSpeciesHint(e.target.value)}>
                  <option value="">Let AI detect</option>
                  {SPECIES.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </Field>

              {preview && (
                <div className="flex flex-wrap items-center gap-3">
                  <button type="button" onClick={() => { setPreview(null); setFile(null); setResult(null); setSubmitted(null); }} className="btn-ghost !py-2 text-sm"><RotateCcw className="h-4 w-4" />Retake Photo</button>
                  <span className="text-xs text-cocoa-soft">{file?.name}</span>
                </div>
              )}

              <button type="button" onClick={analyze} disabled={!file || busy} className="btn-primary w-full">
                {busy ? <><Loader2 className="h-4 w-4 animate-spin" />Analyzing photo…</> : <><Sparkles className="h-4 w-4" />Analyze with AI</>}
              </button>

              {busy && (
                <div className="space-y-2" role="status" aria-live="polite">
                  <div className="pn-ai-progress-bar"><div className="pn-ai-progress-fill" style={{ width: `${progress}%` }} /></div>
                  <p className="text-center text-xs text-cocoa-soft">Checking the photo, extracting visual features and comparing profiles… {progress}%</p>
                </div>
              )}
              {err && <p className="rounded-2xl bg-red-100 p-3 text-sm text-red-700">{err}</p>}
            </div>
          </div>
        </div>
      </Section>

      {result && (
        <Section title="2. Visually similar pets" subtitle="Ranked by cosine similarity of CLIP image embeddings. Highest score first.">
          <div className="mb-5 flex items-start gap-2 rounded-3xl border-2 border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
            <span>
              These are visual leads only — never assume a match is confirmed from a photo. Owners are only contacted after a found-pet report is submitted and a score is strictly above 50%.
              {result.candidates_available === false && ' The public pet profile index is currently unavailable.'}
              {result.fallback === 'public_tables' && ' Migration 003 is not applied yet; using public profile data and the existing AI-match notification flow.'}
            </span>
          </div>

          {matches.length === 0 ? (
            <div className="card text-center text-cocoa-soft">
              <p className="text-lg font-bold">No visually similar pets above 50%</p>
              <p className="mt-1 text-sm">You can still help by raising a found-pet report below — the community and nearby members will be alerted.</p>
            </div>
          ) : (
            <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
              {matches.map((m, i) => (
                <div key={`${m.pet_id || m.lost_report_id || i}`} className="card overflow-hidden !p-0">
                  <div className="relative">
                    <img src={m.photo_url || placeholderImg} alt={m.pet_name || 'Pet'} className="h-48 w-full object-cover" />
                    <span className="badge absolute left-3 top-3 bg-white/95 text-nova-dark">#{i + 1} · {m.similarity_percent}%</span>
                    {m.lost_status === 'approved' && <span className="badge absolute right-3 top-3 bg-red-600 text-white">Reported lost</span>}
                  </div>
                  <div className="space-y-2 p-5">
                    <p className="font-display text-xl font-extrabold">{m.pet_name || 'Unnamed pet'}</p>
                    <p className="text-sm text-cocoa-soft">{[m.species, m.breed].filter(Boolean).join(' · ')}{m.color ? ` · ${m.color}` : ''}</p>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`badge ${CATEGORY_STYLE[m.category] || 'bg-sand text-cocoa'}`}>{m.category}</span>
                      <span className="badge bg-nova/10 text-nova-dark">{m.similarity_percent}% visual similarity</span>
                    </div>
                    <p className="text-xs text-cocoa-soft">
                      {m.last_seen_location ? `Last reported near ${m.last_seen_location}${m.city ? `, ${m.city}` : ''}` : 'No last-seen location shared'}
                      {m.last_seen_at ? ` · ${fmtDate(m.last_seen_at)}` : ''}
                    </p>
                    <div className="flex flex-wrap gap-2 pt-1">
                      {m.qr_code ? (
                        <Link to={`/pet/identify/${m.qr_code}`} className="btn-ghost !py-1.5 text-xs"><Eye className="h-4 w-4" />View Pet Details</Link>
                      ) : m.lost_report_id ? (
                        <Link to={`/pets/lost/${m.lost_report_id}`} className="btn-ghost !py-1.5 text-xs"><Eye className="h-4 w-4" />View Pet Details</Link>
                      ) : (
                        <button type="button" onClick={() => setDetail(m)} className="btn-ghost !py-1.5 text-xs"><Eye className="h-4 w-4" />View Pet Details</button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Section>
      )}

      {detail && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-cocoa/60 p-4" onClick={() => setDetail(null)}>
          <div className="card w-full max-w-md !p-0" onClick={(e) => e.stopPropagation()}>
            <img src={detail.photo_url || placeholderImg} alt="" className="h-52 w-full rounded-t-3xl object-cover" />
            <div className="space-y-2 p-6">
              <div className="flex items-center justify-between"><h3 className="text-2xl font-extrabold">{detail.pet_name || 'Pet'}</h3><button onClick={() => setDetail(null)} aria-label="Close"><X /></button></div>
              <p className="text-sm text-cocoa-soft">{[detail.species, detail.breed, detail.color].filter(Boolean).join(' · ')}</p>
              {detail.license_no && <p className="font-mono text-xs text-cocoa-soft">License {detail.license_no}</p>}
              <p className="text-sm">Visual similarity: <b>{detail.similarity_percent}%</b> ({detail.category})</p>
              <p className="text-xs text-green-800"><ShieldCheck className="mr-1 inline h-4 w-4" />Owner contact details are private.</p>
            </div>
          </div>
        </div>
      )}

      {result && !submitted && (
        <Section title="Have you found this pet? Raise a Found Pet Report." subtitle="Identifying a pet does not create a report. Review the details below before submitting.">
          {!user ? (
            <div className="card flex flex-wrap items-center justify-between gap-3">
              <p>Please sign in with a verified account to file an official found-pet report and notify matching owners.</p>
              <Link to="/login" className="btn-primary">Sign in to continue</Link>
            </div>
          ) : !showReport ? (
            <button type="button" onClick={() => setShowReport(true)} className="btn-primary">I found this pet — open the report form</button>
          ) : stage === 'form' ? (
            <form className="card space-y-5" onSubmit={(e) => { e.preventDefault(); setStage('review'); }}>
              <div className="grid gap-4 md:grid-cols-2">
                <Field label="Species">
                  <select className="input" value={form.species} onChange={(e) => setForm({ ...form, species: e.target.value })}>
                    {SPECIES.map((s) => <option key={s} value={s}>{s}</option>)}
                  </select>
                </Field>
                <Field label="Approximate breed"><input className="input" value={form.breed_guess} onChange={(e) => setForm({ ...form, breed_guess: e.target.value })} placeholder="e.g. Labrador mix" /></Field>
                <Field label="Observed colour"><input className="input" value={form.color_description} onChange={(e) => setForm({ ...form, color_description: e.target.value })} placeholder="Golden brown, white chest" /></Field>
                <Field label="City"><input className="input" value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} /></Field>
                <Field label="Date and time found"><input type="datetime-local" required className="input" value={form.found_at} onChange={(e) => setForm({ ...form, found_at: e.target.value })} /></Field>
                <Field label="Your name"><input required className="input" value={form.finder_name} onChange={(e) => setForm({ ...form, finder_name: e.target.value })} /></Field>
                <Field label="Your phone"><input required className="input" value={form.finder_phone} onChange={(e) => setForm({ ...form, finder_phone: e.target.value })} /></Field>
                <Field label="Safe contact preference">
                  <select className="input" value={form.contact_preference} onChange={(e) => setForm({ ...form, contact_preference: e.target.value })}>
                    <option value="in_app_message">PetNova in-app messages (recommended)</option>
                    <option value="phone_if_matched">Share phone after owner confirms</option>
                    <option value="email_if_matched">Share email after owner confirms</option>
                  </select>
                </Field>
              </div>
              <Field label="Observed location / landmark" hint={`Captured photo: ${file?.name || 'attached'}`}>
                <input required className="input" value={form.found_location} onChange={(e) => setForm({ ...form, found_location: e.target.value })} placeholder="Near a public landmark, not a home address" />
              </Field>
              <button type="button" onClick={locate} className="btn-ghost !py-2 text-sm"><MapPin className="h-4 w-4" />{pos ? 'GPS location captured ✓' : 'Share GPS location (optional)'}</button>
              {pos && <MapPicker value={pos} onChange={setPos} height={220} />}
              <Field label="Additional description"><textarea rows={3} className="input" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Where is the pet now? Is it safe with you?" /></Field>
              <Field label="Notes for the owner"><textarea rows={2} className="input" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
              <button className="btn-primary w-full">Review report</button>
            </form>
          ) : (
            <div className="card space-y-4">
              <h3 className="text-xl font-extrabold">Review before submitting</h3>
              <div className="grid gap-4 md:grid-cols-[200px_1fr]">
                <img src={preview} alt="Captured pet" className="h-40 w-full rounded-2xl object-cover" />
                <div className="space-y-1 text-sm">
                  <p><b>Photo:</b> {file?.name}</p>
                  <p><b>Species / breed:</b> {form.species} · {form.breed_guess || 'not specified'}</p>
                  <p><b>Location:</b> {form.found_location}, {form.city}{pos ? ' (GPS included)' : ''}</p>
                  <p><b>Found:</b> {fmtDate(form.found_at)}</p>
                  <p><b>Contact:</b> {form.finder_name}, {form.finder_phone}</p>
                  <p><b>AI leads:</b> {matches.length} pets above 50% visual similarity</p>
                </div>
              </div>
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-1" />I confirm this information is accurate and consent to secure contact with matching pet owners.</label>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => setStage('form')} className="btn-ghost">Edit details</button>
                <button type="button" disabled={!agreed || submitting} onClick={submitReport} className="btn-primary">
                  {submitting ? <><Loader2 className="h-4 w-4 animate-spin" />Submitting…</> : 'Confirm & Submit Found Pet Report'}
                </button>
              </div>
            </div>
          )}
        </Section>
      )}

      {submitted && (
        <Section title="Report submitted">
          <div className="card space-y-3">
            <p className="flex items-center gap-2 text-lg font-extrabold text-green-800"><CheckCircle2 className="h-6 w-6" />Found-pet report saved</p>
            <p className="font-mono font-bold">Report ID: {submitted.found_pet_report?.report_code || submitted.camera_result?.report_code}</p>
            <p className="text-sm text-cocoa-soft">
              {submitted.camera_result?.notified
                ? `${submitted.camera_result.notified} owner${submitted.camera_result.notified === 1 ? '' : 's'} with a visual match above 50% were notified. Owners can now review, contact you securely or reject the lead.`
                : 'No owner notification was triggered. The report is live for the community and nearby members.'}
            </p>
            <p className="text-xs text-amber-800">A visual match above 50% is a lead, not a confirmed identity. Reports stay open until the relevant parties confirm a reunion.</p>
            <div className="flex flex-wrap gap-2">
              <Link to="/dashboard?tab=ai_found_matches" className="btn-ghost">Open my matches dashboard</Link>
              <button type="button" onClick={() => { setResult(null); setFile(null); setPreview(null); setShowReport(false); setSubmitted(null); }} className="btn-ghost">Identify another pet</button>
            </div>
          </div>
        </Section>
      )}
    </>
  );
}
