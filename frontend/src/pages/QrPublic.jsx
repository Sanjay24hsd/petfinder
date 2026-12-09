import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertTriangle, Camera, CheckCircle2, MapPin, ShieldCheck } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { Field, PhotoInput, Spinner } from '../components/Common';
import { lookupQrPublic, submitQrFoundReport } from '../lib/petnovaApi';
import { compressImage, fmtDate, getPosition, placeholderImg, uploadPhotos } from '../lib/util';

/** Public page opened when someone scans a pet's QR tag. Shows only privacy-safe fields. */
export default function QrPublic() {
  const { code, token } = useParams();
  const qrCode = token || code;
  const { user } = useAuth();
  const [pet, setPet] = useState(null);
  const [imgIdx, setImgIdx] = useState(0);
  const [showForm, setShowForm] = useState(false);
  const [pos, setPos] = useState(null);
  const [files, setFiles] = useState([]);
  const [f, setF] = useState({ name: '', phone: '', location_text: '', note: '' });
  const [status, setStatus] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setPet(null);
    lookupQrPublic(qrCode)
      .then((d) => setPet(d || false))
      .catch(() => setPet(false));
  }, [qrCode]);

  if (pet === null) return <Spinner />;
  if (pet === false) {
    return (
      <div className="mx-auto max-w-lg space-y-4 px-4 py-24 text-center">
        <p className="text-2xl font-extrabold">This tag is not active or does not exist.</p>
        <p className="text-sm text-cocoa-soft">The owner may have rotated or deactivated this tag.</p>
        <Link to="/scan" className="btn-primary">Search by License / Pet ID</Link>
      </div>
    );
  }

  const photos = pet.photos?.length ? pet.photos : [pet.photo_url || placeholderImg];
  const locate = () =>
    getPosition()
      .then((coords) => {
        setPos(coords);
        setF((prev) => ({
          ...prev,
          location_text: prev.location_text || `${coords[0].toFixed(4)}, ${coords[1].toFixed(4)}`,
        }));
      })
      .catch(() => setErr('Could not get your GPS location. Please type a landmark instead.'));

  async function submit(e) {
    e.preventDefault();
    setErr('');
    setStatus('');
    setBusy(true);
    try {
      let photoUrls = [];
      if (files.length && user) {
        const prepared = await Promise.all(files.map((x) => compressImage(x)));
        photoUrls = await uploadPhotos(prepared, user.id, 'qr-found');
      }
      const res = await submitQrFoundReport({
        code: qrCode,
        lat: pos?.[0] ?? null,
        lng: pos?.[1] ?? null,
        locationText: f.location_text,
        note: f.note,
        finderName: f.name,
        finderPhone: f.phone,
        photoUrls,
      });
      setStatus(`Thank you! ${res?.report_code ? `Report ${res.report_code} saved and ` : ''}${pet.owner_first_name} has been notified.`);
      setF({ name: '', phone: '', location_text: '', note: '' });
      setFiles([]);
      setShowForm(false);
    } catch (x) {
      setErr(x.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-xl space-y-5 px-4 py-10">
      {pet.is_missing && (
        <div className="flex items-start gap-3 rounded-3xl border-2 border-red-400 bg-red-50 p-4 text-red-900">
          <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0 text-red-600" />
          <div>
            <p className="font-extrabold">REPORTED MISSING: Please help {pet.name} get home!</p>
            {pet.missing_report && (
              <p className="text-sm">
                Last seen near {pet.missing_report.last_seen_location}, {pet.missing_report.city} ({fmtDate(pet.missing_report.last_seen_at)})
              </p>
            )}
          </div>
        </div>
      )}

      <div className="card overflow-hidden !p-0 text-center">
        <div className="relative">
          <img src={photos[imgIdx]} alt={pet.name} className="h-64 w-full object-cover" />
          <span className={`badge absolute right-4 top-4 ${pet.is_missing ? 'bg-red-600 text-white' : 'bg-green-100 text-green-800'}`}>
            {pet.is_missing ? 'MISSING' : 'PetNova ID Tag'}
          </span>
        </div>

        {photos.length > 1 && (
          <div className="flex gap-2 overflow-x-auto bg-sand/50 p-3">
            {photos.map((url, idx) => (
              <button key={url} type="button" onClick={() => setImgIdx(idx)}>
                <img src={url} alt="" className={`h-14 w-14 rounded-xl object-cover ${idx === imgIdx ? 'ring-2 ring-nova' : 'opacity-75'}`} />
              </button>
            ))}
          </div>
        )}

        <div className="space-y-2 p-6">
          <span className="badge bg-nova/15 text-nova-dark">PetNova ID tag</span>
          {pet.license_no && <p className="font-mono text-sm font-bold tracking-wide text-cocoa-soft">License {pet.license_no}</p>}
          <h1 className="text-4xl font-extrabold">Hi, I&apos;m {pet.name}</h1>
          <p className="text-cocoa-soft">{[pet.species, pet.breed, pet.color, pet.age, pet.gender].filter(Boolean).join(' · ')}</p>
          {pet.marks && <p className="rounded-2xl bg-sand px-4 py-2 text-sm"><b>Marks:</b> {pet.marks}</p>}
          {pet.general_location && (
            <p className="text-sm text-cocoa-soft"><MapPin className="mr-1 inline h-4 w-4 text-nova" />General area: {pet.general_location}</p>
          )}
          <p className="flex items-center justify-center gap-1 pt-1 text-xs text-cocoa-soft">
            <ShieldCheck className="h-4 w-4 text-green-700" />
            Owner phone &amp; home address stay private. Help me get home to {pet.owner_first_name}.
          </p>
          <div className="pt-2">
            <button type="button" onClick={() => setShowForm(true)} className="btn-primary w-full">
              <Camera className="h-4 w-4" /> Found This Pet
            </button>
          </div>
        </div>
      </div>

      {status && (
        <div className="flex items-start gap-2 rounded-3xl bg-green-100 p-4 text-sm text-green-900">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" />
          <span>{status}</span>
        </div>
      )}

      {(showForm || pet.is_missing) && (
        <form onSubmit={submit} className="card space-y-4">
          <h2 className="text-xl font-extrabold">I found {pet.name}</h2>
          <p className="text-sm text-cocoa-soft">The owner&apos;s details stay private. Your message and location go only to the owner.</p>
          <button type="button" onClick={locate} className="btn-ghost !py-2 text-sm">
            <MapPin className="h-4 w-4" /> {pos ? 'Location captured ✓' : 'Share my location'}
          </button>
          <Field label="Found location / landmark">
            <input className="input" value={f.location_text} onChange={(e) => setF({ ...f, location_text: e.target.value })} placeholder="Near Indiranagar Metro…" />
          </Field>
          {user && <PhotoInput files={files} setFiles={setFiles} max={4} />}
          {!user && files.length === 0 && (
            <p className="text-xs text-cocoa-soft">
              Want to attach found-pet photos? <Link to="/login" className="font-bold text-nova underline">Sign in</Link> or submit location &amp; contact directly below.
            </p>
          )}
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="Your name"><input required className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
            <Field label="Your phone"><input required className="input" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
          </div>
          <Field label="Message"><textarea rows={3} className="input" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} placeholder="Where is the pet now? Is it safe with you?" /></Field>
          {err && <p className="rounded-2xl bg-red-100 p-3 text-sm text-red-700">{err}</p>}
          <button className="btn-primary w-full" disabled={busy}>{busy ? 'Sending…' : 'Notify the owner'}</button>
        </form>
      )}
    </div>
  );
}
