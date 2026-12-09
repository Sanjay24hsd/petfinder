import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Camera, CheckCircle2, Lock, Plus, Shield, Trash2, Upload } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../lib/auth';
import { useToast } from '../Toast';
import { Field, Empty, Spinner } from '../Common';
import { analyzePhotos, assertPets, toVector } from '../../lib/ai';
import { addPetPhotosBatch, isMigrationRequiredError, updatePetPrivacySettings } from '../../lib/petnovaApi';
import { PET_ANGLES, SPECIES, SPECIES_CODES, compressImage, copyText, placeholderImg, uploadPhotos } from '../../lib/util';

export function AddPetSection({ onCreated }) {
  const { user } = useAuth();
  const toast = useToast();
  const [f, setF] = useState({
    name: '',
    species: 'Dog',
    breed: '',
    age: '',
    gender: '',
    color: '',
    weight: '',
    marks: '',
    microchip: '',
    medical_info: '',
    vaccination_info: '',
    owner_contact: '',
    registered_location: 'Bengaluru',
  });
  const [privacy, setPrivacy] = useState({
    show_pet_name: true,
    show_photos: true,
    show_distinctive_marks: true,
    show_general_location: true,
    allow_ai_matching: true,
    show_owner_first_name_on_qr: true,
  });
  const [angleFiles, setAngleFiles] = useState({});
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [createdInfo, setCreatedInfo] = useState(null);

  const setField = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const pickAngle = (angleKey, file) => {
    if (!file) return;
    setAngleFiles((prev) => ({
      ...prev,
      [angleKey]: { file, preview: URL.createObjectURL(file) },
    }));
  };

  const removeAngle = (angleKey) => {
    setAngleFiles((prev) => {
      const next = { ...prev };
      if (next[angleKey]?.preview) URL.revokeObjectURL(next[angleKey].preview);
      delete next[angleKey];
      return next;
    });
  };

  async function submit(e) {
    e.preventDefault();
    setErr('');
    setCreatedInfo(null);
    const entries = Object.entries(angleFiles);
    if (!entries.length) {
      return setErr('Add at least one clear pet photograph (all 7 angle slots are supported for accurate AI matching).');
    }

    try {
      setBusy('Verifying pet photographs with AI (first run downloads CLIP)…');
      const rawFiles = entries.map(([, v]) => v.file);
      const prepared = await Promise.all(rawFiles.map((x) => compressImage(x)));
      const ai = await analyzePhotos(prepared);
      assertPets(ai, f.species);

      setBusy('Uploading multi-angle photographs…');
      const urls = await uploadPhotos(prepared, user.id, 'pets');

      setBusy('Saving pet profile, privacy & QR tag…');
      const baseInsert = {
        owner_id: user.id,
        name: f.name,
        species: f.species,
        breed: f.breed || null,
        color: f.color || null,
        age: f.age || null,
        gender: f.gender || null,
        marks: f.marks || null,
        microchip: f.microchip || null,
        photo_url: urls[0],
        embedding: toVector(ai.embedding),
        weight: f.weight || null,
        medical_info: f.medical_info || null,
        vaccination_info: f.vaccination_info || null,
        owner_contact: f.owner_contact || null,
        registered_location: f.registered_location || null,
        status: 'registered',
      };

      let { data, error } = await supabase.from('pets').insert(baseInsert).select().single();
      if (error && isMigrationRequiredError(error)) {
        // Fallback to v2 core columns if migration 002 has not been run yet
        const coreInsert = {
          owner_id: user.id,
          name: f.name,
          species: f.species,
          breed: f.breed || null,
          color: f.color || null,
          age: f.age || null,
          gender: f.gender || null,
          marks: f.marks || null,
          microchip: f.microchip || null,
          photo_url: urls[0],
          embedding: toVector(ai.embedding),
        };
        const retry = await supabase.from('pets').insert(coreInsert).select().single();
        data = retry.data;
        error = retry.error;
      }
      if (error) throw error;

      // Save multi-angle pet_photos + per-pet privacy settings (graceful if migration pending)
      await addPetPhotosBatch({
        petId: data.id,
        ownerId: user.id,
        items: entries.map(([angleKey], idx) => ({
          angle: angleKey,
          photo_url: urls[idx],
          embedding: ai.embedding,
          is_public: true,
          ai_accessible: privacy.allow_ai_matching,
        })),
      }).catch(() => {});
      await updatePetPrivacySettings(data.id, privacy).catch(() => {});

      const { data: qrRow } = await supabase.from('qr_codes').insert({ pet_id: data.id }).select().single();
      const { data: n } = await supabase.rpc('process_pet', { pid: data.id });

      toast(
        n > 0
          ? `${data.name} registered! ${n} found pet${n > 1 ? 's look' : ' looks'} similar—check your alerts.`
          : `${data.name} registered! License ${data.license_no}`,
        { type: 'success' }
      );

      setCreatedInfo({ name: data.name, license_no: data.license_no, code: qrRow?.code });
      setF({
        name: '', species: 'Dog', breed: '', age: '', gender: '', color: '', weight: '',
        marks: '', microchip: '', medical_info: '', vaccination_info: '', owner_contact: '', registered_location: 'Bengaluru',
      });
      Object.values(angleFiles).forEach((v) => v?.preview && URL.revokeObjectURL(v.preview));
      setAngleFiles({});
      onCreated?.();
    } catch (x) {
      setErr(x.message);
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-extrabold">Add New Pet</h1>
        <p className="mt-1 text-sm text-cocoa-soft">
          Register your pet with multi-angle photos to generate an immutable License ID, QR collar tag, and AI visual profile.
        </p>
      </div>

      {createdInfo && (
        <div className="flex items-start gap-3 rounded-3xl bg-green-100 p-5 text-green-900">
          <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0" />
          <div className="space-y-1 text-sm">
            <p className="font-extrabold">{createdInfo.name} registered! License ID: <span className="font-mono">{createdInfo.license_no}</span></p>
            {createdInfo.code && (
              <Link to={`/pet/identify/${createdInfo.code}`} className="font-bold underline">
                Open Public QR Identification Page →
              </Link>
            )}
          </div>
        </div>
      )}

      <form onSubmit={submit} className="space-y-6">
        <div className="card space-y-4">
          <h2 className="text-xl font-extrabold">Pet Information</h2>
          <div className="grid gap-4 md:grid-cols-3">
            <Field label="Pet name *"><input required className="input" value={f.name} onChange={setField('name')} /></Field>
            <Field label="Pet type *"><select className="input" value={f.species} onChange={setField('species')}>{SPECIES.map((s) => <option key={s}>{s}</option>)}</select></Field>
            <Field label="Breed"><input className="input" value={f.breed} onChange={setField('breed')} placeholder="e.g. Labrador" /></Field>
            <Field label="Age"><input className="input" value={f.age} onChange={setField('age')} placeholder="e.g. 2 years" /></Field>
            <Field label="Gender"><select className="input" value={f.gender} onChange={setField('gender')}><option value="">Select</option><option>Male</option><option>Female</option></select></Field>
            <Field label="Color"><input className="input" value={f.color} onChange={setField('color')} placeholder="e.g. Golden" /></Field>
            <Field label="Weight (optional)"><input className="input" value={f.weight} onChange={setField('weight')} placeholder="e.g. 18 kg" /></Field>
            <Field label="Registered location"><input className="input" value={f.registered_location} onChange={setField('registered_location')} placeholder="e.g. Indiranagar, Bengaluru" /></Field>
            <Field label="Microchip ID"><input className="input" value={f.microchip} onChange={setField('microchip')} /></Field>
          </div>
          <Field label="Distinctive marks" hint="Spots, scars, notched ear, patches…"><input className="input" value={f.marks} onChange={setField('marks')} /></Field>

          <div className="space-y-3 rounded-2xl border border-cocoa/10 bg-cream p-4">
            <p className="flex items-center gap-2 text-sm font-extrabold">
              <Lock className="h-4 w-4 text-nova" /> Private Pet &amp; Owner Records (Never Shown on QR Scans or Public Posts)
            </p>
            <div className="grid gap-4 md:grid-cols-3">
              <Field label="Medical info (private)"><textarea rows={2} className="input" value={f.medical_info} onChange={setField('medical_info')} /></Field>
              <Field label="Vaccination info (optional)"><textarea rows={2} className="input" value={f.vaccination_info} onChange={setField('vaccination_info')} /></Field>
              <Field label="Owner contact details (private)"><textarea rows={2} className="input" value={f.owner_contact} onChange={setField('owner_contact')} /></Field>
            </div>
          </div>
        </div>

        <div className="card space-y-4">
          <h2 className="text-xl font-extrabold">Multi-Angle Pet Photographs ({Object.keys(angleFiles).length}/7 angles)</h2>
          <p className="text-xs text-cocoa-soft">
            AI verifies every photo shows a pet matching the selected animal type. License codes: {Object.entries(SPECIES_CODES).map(([s, c]) => `${c}=${s}`).join(', ')}.
          </p>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {PET_ANGLES.map((ang) => {
              const item = angleFiles[ang.key];
              return (
                <div key={ang.key} className="space-y-2 rounded-2xl border border-dashed border-cocoa/25 bg-cream/60 p-3 text-center">
                  <p className="text-xs font-extrabold">{ang.label}</p>
                  {item ? (
                    <div className="relative">
                      <img src={item.preview} alt={ang.label} className="h-28 w-full rounded-xl object-cover" />
                      <button type="button" onClick={() => removeAngle(ang.key)} className="absolute right-1.5 top-1.5 rounded-full bg-cocoa/80 p-1 text-white hover:bg-red-600" title="Remove">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <label className="grid h-28 cursor-pointer place-items-center rounded-xl bg-white/80 text-xs font-bold text-cocoa-soft hover:text-nova">
                      <span className="flex flex-col items-center gap-1"><Upload className="h-5 w-5" /> Upload</span>
                      <input type="file" accept="image/*" className="hidden" onChange={(e) => pickAngle(ang.key, e.target.files?.[0])} />
                    </label>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="card space-y-3">
          <h2 className="flex items-center gap-2 text-xl font-extrabold"><Shield className="h-5 w-5 text-nova" /> Per-Pet Privacy Controls</h2>
          <div className="grid gap-2 sm:grid-cols-2">
            {[
              ['show_pet_name', 'Show pet name on QR & public listings'],
              ['show_photos', 'Display public pet photos on QR identification page'],
              ['show_distinctive_marks', 'Show distinctive markings publicly'],
              ['show_general_location', 'Show general neighbourhood/city'],
              ['allow_ai_matching', 'Allow AI matching against found-pet photos'],
              ['show_owner_first_name_on_qr', 'Show owner first name on QR scan page'],
            ].map(([k, label]) => (
              <label key={k} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={privacy[k]} onChange={(e) => setPrivacy({ ...privacy, [k]: e.target.checked })} />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </div>

        {err && <p className="rounded-2xl bg-red-100 p-3 text-sm text-red-700">{err}</p>}
        <button className="btn-primary w-full" disabled={Boolean(busy)}>{busy || 'Register & create QR tag'}</button>
      </form>
    </div>
  );
}

export function MyPetsSection({ pets, reload, onReportMissing, onGoAdd }) {
  const toast = useToast();
  if (!pets) return <Spinner />;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl font-extrabold">My Registered Pets</h1>
          <p className="text-sm text-cocoa-soft">Manage pet profiles, copy license IDs, or report a missing pet.</p>
        </div>
        <button type="button" onClick={onGoAdd} className="btn-primary !px-5 !py-2.5 text-sm">
          <Plus className="h-4 w-4" /> Add New Pet
        </button>
      </div>

      {pets.length === 0 ? (
        <Empty>No pets registered yet. Click &ldquo;Add New Pet&rdquo; to register your first pet.</Empty>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {pets.map((p) => (
            <div key={p.id} className="card space-y-3 !p-4">
              <div className="flex gap-4">
                <img src={p.photo_url || placeholderImg} alt={p.name} className="h-24 w-24 rounded-2xl object-cover" />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-lg font-extrabold">{p.name}</p>
                    <span className={`badge ${p.status === 'missing' ? 'bg-red-100 text-red-700' : p.status === 'found_reunited' ? 'bg-green-100 text-green-800' : 'bg-sand text-cocoa'}`}>
                      {p.status === 'missing' ? 'MISSING' : p.status === 'found_reunited' ? 'Reunited' : 'Registered'}
                    </span>
                  </div>
                  <p className="text-sm text-cocoa-soft">{[p.species, p.breed, p.color, p.weight].filter(Boolean).join(' · ')}</p>
                  <button
                    type="button"
                    className="block max-w-full truncate font-mono text-xs font-bold text-nova"
                    onClick={async () => toast((await copyText(p.license_no)) ? 'License copied' : p.license_no, { type: 'success' })}
                  >
                    🪪 {p.license_no}
                  </button>
                  <p className="text-xs text-cocoa-soft">{p.photos?.length || 0} reference photo(s)</p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => onReportMissing(p.id)} className="btn !bg-red-600 !px-3.5 !py-1.5 text-xs text-white">
                  REPORT MY PET MISSING
                </button>
                <Link to={`/report/lost?pet=${p.id}`} className="btn-ghost !px-3 !py-1.5 text-xs">Quick Lost Form</Link>
                {p.qr?.code && <Link to={`/pet/identify/${p.qr.code}`} className="btn-ghost !px-3 !py-1.5 text-xs">QR Page</Link>}
                <button
                  type="button"
                  className="btn-ghost !border-red-200 !px-3 !py-1.5 text-xs !text-red-600"
                  onClick={async () => {
                    if (confirm(`Delete ${p.name} and its QR tag?`)) {
                      await supabase.from('pets').delete().eq('id', p.id);
                      reload();
                    }
                  }}
                >
                  Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function PetPhotosSection({ pets, reload }) {
  const { user } = useAuth();
  const [selectedPetId, setSelectedPetId] = useState(pets?.[0]?.id || '');
  const [angle, setAngle] = useState('front_view');
  const [replaceAngle, setReplaceAngle] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  if (!pets) return <Spinner />;
  if (pets.length === 0) return <Empty>Register a pet first to manage multi-angle photographs.</Empty>;

  const pet = pets.find((p) => p.id === selectedPetId) || pets[0];

  async function uploadAnglePhoto(e) {
    const file = e.target.files?.[0];
    if (!file || !pet) return;
    setBusy(true);
    setMsg('');
    try {
      const prepared = await compressImage(file);
      const ai = await analyzePhotos([prepared]);
      assertPets(ai, pet.species);
      const [url] = await uploadPhotos([prepared], user.id, 'pets');
      await addPetPhotosBatch({
        petId: pet.id,
        ownerId: user.id,
        items: [{ angle, photo_url: url, embedding: ai.embedding, is_public: true, ai_accessible: true }],
        replaceAngle,
      });
      setMsg('Photo verified, uploaded, and indexed for AI matching.');
      reload();
    } catch (x) {
      setMsg(x.message);
    } finally {
      setBusy(false);
    }
  }

  async function removePhoto(photoId) {
    if (photoId === 'primary') return setMsg('Add another photo first before replacing the primary photo.');
    if (!confirm('Delete this pet photograph?')) return;
    await supabase.from('pet_photos').delete().eq('id', photoId).eq('owner_id', user.id);
    reload();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-extrabold">Pet Photographs</h1>
        <select className="input w-auto" value={pet.id} onChange={(e) => setSelectedPetId(e.target.value)}>
          {pets.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.license_no})</option>)}
        </select>
      </div>

      <div className="card space-y-4">
        <h2 className="text-lg font-extrabold">Upload or Replace Angle Photo for {pet.name}</h2>
        <div className="flex flex-wrap items-center gap-3">
          <select className="input w-auto" value={angle} onChange={(e) => setAngle(e.target.value)}>
            {PET_ANGLES.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}
            <option value="other">Additional photo</option>
          </select>
          <label className="flex items-center gap-2 text-xs font-bold">
            <input type="checkbox" checked={replaceAngle} onChange={(e) => setReplaceAngle(e.target.checked)} />
            Replace existing photo for this angle
          </label>
          <label className="btn-primary cursor-pointer !px-4 !py-2 text-sm">
            <Camera className="h-4 w-4" /> {busy ? 'Verifying & Uploading…' : 'Choose Photo'}
            <input type="file" accept="image/*" className="hidden" disabled={busy} onChange={uploadAnglePhoto} />
          </label>
        </div>
        {msg && <p className="text-sm font-bold text-nova-dark">{msg}</p>}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-3">
        {(pet.photos || []).map((ph) => (
          <div key={ph.id} className="card space-y-2 !p-3">
            <img src={ph.photo_url} alt={ph.angle} className="h-44 w-full rounded-2xl object-cover" />
            <div className="flex items-center justify-between text-xs">
              <span className="badge bg-sand font-bold">{String(ph.angle || 'photo').replace(/_/g, ' ')}</span>
              {ph.id !== 'primary' && (
                <button type="button" onClick={() => removePhoto(ph.id)} className="font-bold text-red-600 hover:underline">
                  Delete
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
