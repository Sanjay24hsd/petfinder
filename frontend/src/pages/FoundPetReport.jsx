import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import jsQR from 'jsqr';
import {
  Camera,
  CheckCircle2,
  Crosshair,
  Info,
  QrCode,
  Search,
  Sparkles,
  Upload,
} from 'lucide-react';
import { useAuth } from '../lib/auth';
import { Field, PhotoInput } from '../components/Common';
import { MapPicker } from '../components/Map';
import { analyzePhotos, analyzeFoundPetAI, assertPets } from '../lib/ai';
import {
  lookupPetByCodePublic,
  lookupQrPublic,
  submitFoundPetReportFull,
  isMigrationRequiredError,
  MIGRATION_HINT,
} from '../lib/petnovaApi';
import { SPECIES, compressImage, getPosition, placeholderImg, uploadPhotos } from '../lib/util';

const nowLocal = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);

function extractToken(raw) {
  const s = String(raw || '').trim();
  const m = s.match(/\/(?:pet\/identify|q)\/([a-zA-Z0-9_-]+)/);
  return m ? m[1] : s;
}

export default function FoundPetReport({ defaultTab = null, embedded = false }) {
  const { user, profile } = useAuth();
  const [sp] = useSearchParams();
  const nav = useNavigate();

  const initialTab =
    defaultTab ||
    (sp.get('pet_code') ? 'pet_id' : window.location.pathname === '/scan' ? 'qr' : 'found_form');

  const [tab, setTab] = useState(initialTab);
  const [qrInput, setQrInput] = useState('');
  const [petIdInput, setPetIdInput] = useState(sp.get('pet_code') || '');
  const [matchedPet, setMatchedPet] = useState(null);
  const [lookupErr, setLookupErr] = useState('');
  const [submissionMethod, setSubmissionMethod] = useState(sp.get('pet_code') ? 'pet_id_search' : 'community_form');

  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const [camActive, setCamActive] = useState(false);

  const [files, setFiles] = useState([]);
  const [pos, setPos] = useState(null);
  const [f, setF] = useState({
    species: sp.get('species') || 'Dog',
    breed_guess: '',
    color_description: '',
    found_location: '',
    city: 'Bengaluru',
    found_at: nowLocal(),
    description: '',
    contact_preference: 'in_app_message',
    finder_name: profile?.full_name || '',
    finder_phone: profile?.phone || '',
  });
  const [aiProgress, setAiProgress] = useState(0);
  const [busyMsg, setBusyMsg] = useState('');
  const [err, setErr] = useState('');
  const [result, setResult] = useState(null);

  useEffect(() => {
    const code = sp.get('pet_code');
    if (code) lookupByPetId(code);
    return () => stopCamera();
  }, []); // eslint-disable-line

  function stopCamera() {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCamActive(false);
  }

  async function startCamera() {
    setLookupErr('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      streamRef.current = stream;
      setCamActive(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
          scanLoop();
        }
      }, 150);
    } catch {
      setLookupErr('Camera access unavailable or denied. Upload a QR photo or paste the QR token below.');
    }
  }

  function scanLoop() {
    if (!streamRef.current || !videoRef.current || !canvasRef.current) return;
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (video.readyState === video.HAVE_ENOUGH_DATA) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(imgData.data, imgData.width, imgData.height);
      if (code?.data) {
        stopCamera();
        nav(`/pet/identify/${extractToken(code.data)}`);
        return;
      }
    }
    requestAnimationFrame(scanLoop);
  }

  function scanQrImage(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setLookupErr('');
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const decoded = jsQR(data.data, data.width, data.height);
      if (decoded?.data) nav(`/pet/identify/${extractToken(decoded.data)}`);
      else setLookupErr('No QR code detected in that image. Try a clearer photo or paste the token.');
      URL.revokeObjectURL(img.src);
    };
    img.src = URL.createObjectURL(file);
  }

  async function lookupQrToken(e) {
    e.preventDefault();
    setLookupErr('');
    const tok = extractToken(qrInput);
    if (!tok) return;
    try {
      const pet = await lookupQrPublic(tok);
      if (!pet) return setLookupErr('This QR tag is inactive or does not exist.');
      nav(`/pet/identify/${tok}`);
    } catch (x) {
      setLookupErr(x.message);
    }
  }

  async function lookupByPetId(codeArg) {
    const code = (typeof codeArg === 'string' ? codeArg : petIdInput).trim();
    if (!code) return;
    setLookupErr('');
    setMatchedPet(null);
    try {
      const p = await lookupPetByCodePublic(code);
      if (!p) return setLookupErr('No pet found matching that License / Pet ID.');
      setMatchedPet(p);
      setSubmissionMethod('pet_id_search');
      setF((prev) => ({
        ...prev,
        species: p.species || prev.species,
        breed_guess: p.breed || prev.breed_guess,
        color_description: p.color || prev.color_description,
      }));
    } catch (x) {
      setLookupErr(x.message);
    }
  }

  async function submitFound(e) {
    e.preventDefault();
    setErr('');
    setResult(null);
    if (!user) return setErr('Please sign in with a verified account to submit a found-pet report.');
    if (!files.length) return setErr('Please upload at least one clear photo of the found pet.');

    try {
      setAiProgress(20);
      setBusyMsg('Verifying pet photo & generating CLIP embedding…');
      const prepared = await Promise.all(files.map((x) => compressImage(x)));
      const clipRes = await analyzePhotos(prepared);
      assertPets(clipRes, f.species);

      setAiProgress(50);
      setBusyMsg('Uploading found-pet photos securely…');
      const photoUrls = await uploadPhotos(prepared, user.id, 'found-pet-reports');

      setAiProgress(75);
      setBusyMsg('Running AI visual analysis & matching against missing pets…');
      const aiAnalysis = await analyzeFoundPetAI({
        file: prepared[0],
        notes: f.description,
        speciesHint: f.species,
        clipResult: clipRes,
      });

      const out = await submitFoundPetReportFull({
        finderId: user.id,
        submissionMethod,
        petId: matchedPet?.pet_id || null,
        species: f.species,
        breedGuess: f.breed_guess,
        colorDescription: f.color_description,
        foundLocation: f.found_location,
        city: f.city || 'Bengaluru',
        lat: pos?.[0] ?? null,
        lng: pos?.[1] ?? null,
        foundAt: new Date(f.found_at).toISOString(),
        description: f.description,
        contactPreference: f.contact_preference,
        finderName: f.finder_name,
        finderPhone: f.finder_phone,
        photoUrls,
        aiAnalysis,
        embedding: clipRes.embedding,
      });

      setAiProgress(100);
      setResult({ ...out, aiAnalysis });
      setFiles([]);
    } catch (x) {
      setErr(isMigrationRequiredError(x) ? MIGRATION_HINT : x.message);
    } finally {
      setBusyMsg('');
    }
  }

  return (
    <div className={embedded ? 'space-y-6' : 'mx-auto max-w-4xl space-y-6 px-4 py-10'}>
      <div>
        <span className="badge bg-nova/15 text-nova-dark">Community Pet Recovery</span>
        <h1 className="mt-2 text-3xl font-extrabold md:text-4xl">Found a Pet? Identify &amp; Report</h1>
        <p className="mt-1 text-sm text-cocoa-soft">
          Scan a QR collar tag, search a License / Pet ID, or upload photos for CLIP + Gemini visual matching.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {[
          ['qr', 'Method A: Scan QR Code', QrCode],
          ['pet_id', 'Method B: Search License / Pet ID', Search],
          ['found_form', 'Report Found Pet + AI Match', Camera],
        ].map(([k, label, Icon]) => (
          <button
            key={k}
            type="button"
            onClick={() => {
              if (k !== 'qr') stopCamera();
              setTab(k);
            }}
            className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-bold ${
              tab === k ? 'bg-nova text-white' : 'bg-white text-cocoa hover:text-nova'
            }`}
          >
            <Icon className="h-4 w-4" />
            {label}
          </button>
        ))}
      </div>

      {tab === 'qr' && (
        <div className="card space-y-4">
          <h2 className="text-xl font-extrabold">Scan PetNova QR Collar Tag</h2>
          <div className="flex flex-wrap gap-3">
            {!camActive ? (
              <button type="button" onClick={startCamera} className="btn-primary">
                <Camera className="h-4 w-4" /> Start Camera Scanner
              </button>
            ) : (
              <button type="button" onClick={stopCamera} className="btn-ghost">Stop Camera</button>
            )}
            <label className="btn-ghost cursor-pointer">
              <Upload className="h-4 w-4" /> Scan QR from Image
              <input type="file" accept="image/*" className="hidden" onChange={scanQrImage} />
            </label>
          </div>

          {camActive && (
            <div className="pn-scan-reticle mx-auto max-w-sm">
              <video ref={videoRef} className="w-full" playsInline muted />
              <canvas ref={canvasRef} className="hidden" />
            </div>
          )}

          <form onSubmit={lookupQrToken} className="flex flex-wrap gap-2 pt-2">
            <input
              className="input flex-1"
              placeholder="Or paste QR identification URL / code…"
              value={qrInput}
              onChange={(e) => setQrInput(e.target.value)}
            />
            <button className="btn-primary">Validate Token</button>
          </form>
          {lookupErr && <p className="rounded-2xl bg-red-100 p-3 text-sm text-red-700">{lookupErr}</p>}
        </div>
      )}

      {tab === 'pet_id' && (
        <div className="card space-y-4">
          <h2 className="text-xl font-extrabold">Search by License / Pet ID</h2>
          <p className="text-sm text-cocoa-soft">
            Enter the License or Report ID (e.g. <code className="font-bold">D-LABRADOR-7K3M9Q</code> or <code className="font-bold">PN-L-...</code>).
          </p>
          <form onSubmit={(e) => { e.preventDefault(); lookupByPetId(); }} className="flex flex-wrap gap-2">
            <input
              className="input flex-1"
              required
              placeholder="Enter Pet License / Report ID"
              value={petIdInput}
              onChange={(e) => setPetIdInput(e.target.value)}
            />
            <button className="btn-primary">Search Pet ID</button>
          </form>
          {lookupErr && <p className="rounded-2xl bg-red-100 p-3 text-sm text-red-700">{lookupErr}</p>}

          {matchedPet && (
            <div className="space-y-3 rounded-3xl border border-nova/30 bg-cream p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-3">
                  <img src={matchedPet.photos?.[0] || matchedPet.photo_url || placeholderImg} alt="" className="h-16 w-16 rounded-2xl object-cover" />
                  <div>
                    <p className="text-lg font-extrabold">{matchedPet.name}</p>
                    <p className="text-xs text-cocoa-soft">
                      {matchedPet.license_no} · {[matchedPet.species, matchedPet.breed, matchedPet.color].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                </div>
                <span className={`badge ${matchedPet.is_missing ? 'bg-red-600 text-white' : 'bg-green-100 text-green-800'}`}>
                  {matchedPet.is_missing ? 'REPORTED MISSING' : 'Registered'}
                </span>
              </div>
              {matchedPet.marks && <p className="text-sm"><b>Marks:</b> {matchedPet.marks}</p>}
              {matchedPet.general_location && <p className="text-sm"><b>General area:</b> {matchedPet.general_location}</p>}
              <button type="button" onClick={() => setTab('found_form')} className="btn-primary text-sm">
                Open Found Pet Submission Form for {matchedPet.name}
              </button>
            </div>
          )}
        </div>
      )}

      {tab === 'found_form' && (
        <form onSubmit={submitFound} className="card space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xl font-extrabold">Submit Found Pet Report</h2>
            {matchedPet && <span className="badge bg-amber-100 text-amber-800">Linked to {matchedPet.name} ({matchedPet.license_no})</span>}
          </div>

          {!user && (
            <div className="flex items-center justify-between gap-3 rounded-2xl bg-sand p-3 text-sm">
              <span>Sign in with your verified account to submit a found-pet report and enable AI matching.</span>
              <Link to="/login" state={{ from: '/found-pet' }} className="btn-primary !px-4 !py-1.5 text-xs">Sign in</Link>
            </div>
          )}

          <PhotoInput files={files} setFiles={setFiles} max={5} required />

          <div className="grid gap-4 md:grid-cols-3">
            <Field label="Pet type *">
              <select className="input" value={f.species} onChange={(e) => setF({ ...f, species: e.target.value })}>
                {SPECIES.map((s) => <option key={s}>{s}</option>)}
              </select>
            </Field>
            <Field label="Estimated breed">
              <input className="input" value={f.breed_guess} onChange={(e) => setF({ ...f, breed_guess: e.target.value })} placeholder="e.g. Golden Retriever mix" />
            </Field>
            <Field label="Fur / color description">
              <input className="input" value={f.color_description} onChange={(e) => setF({ ...f, color_description: e.target.value })} placeholder="e.g. Golden brown" />
            </Field>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <Field label="Found location / landmark *">
              <input required className="input" value={f.found_location} onChange={(e) => setF({ ...f, found_location: e.target.value })} placeholder="e.g. Koramangala 4th Block" />
            </Field>
            <Field label="City *">
              <input required className="input" value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} />
            </Field>
            <Field label="Date & time found *">
              <input type="datetime-local" required max={nowLocal()} className="input" value={f.found_at} onChange={(e) => setF({ ...f, found_at: e.target.value })} />
            </Field>
          </div>

          <div className="space-y-2">
            <button type="button" className="btn-ghost !py-2 text-sm" onClick={() => getPosition().then(setPos).catch(() => setErr('Could not read GPS. Tap the map instead.'))}>
              <Crosshair className="h-4 w-4" /> {pos ? 'Location pinned ✓' : 'Use my current GPS location'}
            </button>
            <MapPicker value={pos} onChange={setPos} height={220} />
          </div>

          <Field label="Additional description *">
            <textarea required rows={3} className="input" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="Collar, condition, behavior, whether safe with you…" />
          </Field>

          <div className="grid gap-4 md:grid-cols-3">
            <Field label="Contact preference">
              <select className="input" value={f.contact_preference} onChange={(e) => setF({ ...f, contact_preference: e.target.value })}>
                <option value="in_app_message">In-app messaging (Recommended)</option>
                <option value="phone_if_matched">Share phone only if matched</option>
                <option value="email_if_matched">Share email only if matched</option>
              </select>
            </Field>
            <Field label="Your name (optional)">
              <input className="input" value={f.finder_name} onChange={(e) => setF({ ...f, finder_name: e.target.value })} />
            </Field>
            <Field label="Phone (optional, private)">
              <input className="input" value={f.finder_phone} onChange={(e) => setF({ ...f, finder_phone: e.target.value })} />
            </Field>
          </div>

          {busyMsg && (
            <div className="space-y-2 rounded-2xl bg-sand p-4">
              <div className="flex items-center justify-between text-xs font-bold">
                <span className="flex items-center gap-1.5"><Sparkles className="h-4 w-4 text-nova" /> {busyMsg}</span>
                <span>{aiProgress}%</span>
              </div>
              <div className="pn-ai-progress-bar">
                <div className="pn-ai-progress-fill" style={{ width: `${aiProgress}%` }} />
              </div>
            </div>
          )}

          {err && <p className="rounded-2xl bg-red-100 p-3 text-sm text-red-700">{err}</p>}
          <button className="btn-primary w-full" disabled={Boolean(busyMsg)}>
            {busyMsg ? 'Analyzing & Matching…' : 'Submit Found Pet Report & Run AI Match'}
          </button>
        </form>
      )}

      {result && (
        <div className="space-y-5">
          <div className="flex items-start gap-3 rounded-3xl bg-green-100 p-5 text-green-900">
            <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0" />
            <div>
              <p className="font-extrabold">
                Found Pet Report Submitted ({result.found_pet_report?.report_code || result.found_report?.report_code})
              </p>
              <p className="text-sm">
                {result.fallback_core
                  ? 'Saved in core Found Reports and checked against Lost Reports and registered pets via pgvector AI matching.'
                  : 'Saved separately from registered pet records and compared against active missing pets.'}
              </p>
            </div>
          </div>

          {result.aiAnalysis && (
            <div className="card space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-lg font-extrabold"><Sparkles className="h-5 w-5 text-nova" /> AI Visual Analysis</h3>
                <span className="badge bg-sand">{result.aiAnalysis.gemini_configured ? result.aiAnalysis.ai_provider : 'CLIP Verification + Embeddings'}</span>
              </div>
              <p className="text-sm text-cocoa-soft">{result.aiAnalysis.summary}</p>
            </div>
          )}

          <div className="card space-y-4">
            <div className="flex items-start gap-2 rounded-2xl bg-amber-50 p-3 text-xs text-amber-900">
              <Info className="mt-0.5 h-4 w-4 shrink-0" />
              <span><b>Manual verification required:</b> AI results are ranked potential matches, not confirmed identities.</span>
            </div>
            <h3 className="text-lg font-extrabold">Potential Missing Pet Matches ({result.matches?.length || 0})</h3>
            {!result.matches?.length ? (
              <p className="text-sm text-cocoa-soft">No matching missing pets above threshold right now.</p>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {result.matches.map((m) => (
                  <div key={m.pet_id} className="flex gap-4 rounded-3xl border border-cocoa/10 bg-cream p-4">
                    <img src={m.reference_photo || placeholderImg} alt="" className="h-24 w-24 rounded-2xl object-cover" />
                    <div className="flex-1 space-y-1 text-sm">
                      <span className="badge bg-amber-100 text-amber-800">{m.category}</span>
                      <p className="font-extrabold">{m.pet_name} · {Math.round((m.similarity || 0) * 100)}% match</p>
                      <p className="text-xs text-cocoa-soft">{[m.species, m.breed, m.color].filter(Boolean).join(' · ')}</p>
                      <p className="text-xs text-cocoa-soft">Last seen: {m.last_seen_location}, {m.city}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
