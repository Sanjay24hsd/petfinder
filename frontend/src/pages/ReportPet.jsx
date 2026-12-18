import { useState, useEffect } from 'react';
import { useParams, useNavigate, useSearchParams, Navigate } from 'react-router-dom';
import { Crosshair } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { Field, PhotoInput } from '../components/Common';
import { MapPicker } from '../components/Map';
import { SPECIES, uploadPhotos, getPosition, compressImage } from '../lib/util';
import { analyzePhotos, assertPets, toVector } from '../lib/ai';
import { isMigrationRequiredError } from '../lib/petnovaApi';

const nowLocal = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);

export default function ReportPet() {
  const { kind } = useParams();
  const [sp] = useSearchParams();
  const { user, profile } = useAuth();
  const nav = useNavigate();
  const lost = kind === 'lost';
  const [pets, setPets] = useState([]);
  const [files, setFiles] = useState([]);
  const [pos, setPos] = useState(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [f, setF] = useState({
    pet_id: '', pet_name: '', species: 'Dog', breed: '', age: '', gender: '', color: '', marks: '', collar: '', microchip: '',
    when: nowLocal(), city: 'Bengaluru', locality: '', landmark: '', description: '', condition: 'Healthy', has_pet: 'true',
    contact_name: profile?.full_name || '', contact_phone: profile?.phone || '',
    allow_social_promotion: true, share_contact_in_campaigns: false,
  });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const registered = pets.find((p) => p.id === f.pet_id);

  useEffect(() => {
    if (!lost) return;
    supabase.from('pets').select('id,name,species,breed,color,age,gender,marks,microchip,photo_url,embedding').eq('owner_id', user.id).order('created_at')
      .then(({ data }) => {
        setPets(data || []);
        const want = (data || []).find((p) => p.id === sp.get('pet'));   // arrives from "Report lost" on My Pets
        if (want) setF((x) => fill(x, want));
      });
  }, [lost, user.id, sp]);

  if (!['lost', 'found'].includes(kind)) return <Navigate to="/report" replace />;

  function fill(x, p) {
    return { ...x, pet_id: p.id, pet_name: p.name, species: p.species, breed: p.breed || '', color: p.color || '', age: p.age || '', gender: p.gender || '', marks: p.marks || '', microchip: p.microchip || '' };
  }
  function pickPet(e) {
    const p = pets.find((x) => x.id === e.target.value);
    setF(p ? fill(f, p) : { ...f, pet_id: '' });
  }

  async function submit(e) {
    e.preventDefault(); setErr('');
    const reuse = lost && registered?.photo_url && registered.embedding && files.length === 0;   // registered pets were already verified
    if (!files.length && !reuse) return setErr('Please add at least one clear photo of the animal. It is needed for AI matching.');
    if (!pos) return setErr('Please choose a location on the map.');
    try {
      let photos; let embedding;
      if (reuse) {
        photos = [registered.photo_url]; embedding = registered.embedding;
      } else {
        setBusy('Checking that the photo shows a pet (first run downloads the AI model)…');
        const prepared = await Promise.all(files.map((x) => compressImage(x)));
        const ai = await analyzePhotos(prepared);
        assertPets(ai, f.species);
        setBusy('Uploading photos…');
        photos = await uploadPhotos(prepared, user.id, kind);
        embedding = toVector(ai.embedding);
      }
      setBusy('Saving report…');
      const base = {
        owner_id: user.id, species: f.species, breed: f.breed || null, age: f.age || null, gender: f.gender || null, color: f.color || null,
        marks: f.marks || null, collar: f.collar || null, city: f.city, locality: f.locality || null, landmark: f.landmark || null,
        lat: pos[0], lng: pos[1], photos, description: f.description || null, embedding,
      };
      const row = lost
        ? {
            ...base,
            pet_id: f.pet_id || null,
            pet_name: f.pet_name || null,
            microchip: f.microchip || null,
            last_seen: new Date(f.when).toISOString(),
            allow_social_promotion: Boolean(f.allow_social_promotion),
            share_contact_in_campaigns: Boolean(f.share_contact_in_campaigns),
          }
        : { ...base, condition: f.condition, has_pet: f.has_pet === 'true', found_at: new Date(f.when).toISOString() };
      let { data, error } = await supabase.from(lost ? 'lost_reports' : 'found_reports').insert(row).select().single();
      if (error && lost && isMigrationRequiredError(error)) {
        const { allow_social_promotion: _a, share_contact_in_campaigns: _b, ...coreRow } = row;
        ({ data, error } = await supabase.from('lost_reports').insert(coreRow).select().single());
      }
      if (error && /_owner_id_fkey|foreign key/i.test(String(error.message || error.details || ''))) {
        const { error: healErr } = await supabase.rpc('ensure_profile');
        if (!healErr) {
          ({ data, error } = await supabase.from(lost ? 'lost_reports' : 'found_reports').insert(row).select().single());
        } else {
          throw new Error('Your profile row is missing in the database. Run backend/supabase/migrations/004_ensure_profile_rpc.sql in your Supabase SQL Editor once.');
        }
      }
      if (error) throw error;
      await supabase.from('report_private').insert({ kind, report_id: data.id, user_id: user.id, contact_name: f.contact_name, contact_phone: f.contact_phone });
      setBusy('Matching with existing reports and registered pets…');
      const { data: result } = await supabase.rpc(lost ? 'process_lost_report' : 'process_found_report', lost ? { lid: data.id } : { fid: data.id });
      nav(`/pets/${kind}/${data.id}?new=1`, { state: { result } });
    } catch (x) { setErr(x.message); setBusy(''); }
  }

  return (
    <form onSubmit={submit} className="mx-auto max-w-3xl space-y-6 px-4 py-12">
      <div>
        <h1 className="text-4xl font-extrabold">{lost ? 'Report a Lost Pet' : 'Report a Found Pet'}</h1>
        <p className="mt-2 text-cocoa-soft">{lost ? 'AI compares your report with found pets. If nothing matches, every PetNova member is alerted.' : 'Thank you for helping. AI checks lost reports and registered pets, and alerts everyone if nothing matches.'}</p>
      </div>

      <div className="card space-y-4">
        <h2 className="text-xl font-extrabold">About the pet</h2>
        {lost && pets.length > 0 && (
          <Field label="Use one of my registered pets (optional)" hint="Its verified photo is reused, so you can skip uploading."><select className="input" onChange={pickPet} value={f.pet_id}><option value="">Enter manually</option>{pets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
        )}
        <div className="grid gap-4 md:grid-cols-2">
          {lost && <Field label="Pet name"><input className="input" value={f.pet_name} onChange={set('pet_name')} /></Field>}
          <Field label="Animal type"><select className="input" value={f.species} onChange={set('species')}>{SPECIES.map((s) => <option key={s}>{s}</option>)}</select></Field>
          <Field label="Breed"><input className="input" value={f.breed} onChange={set('breed')} placeholder="e.g. Indie, Labrador" /></Field>
          <Field label={lost ? 'Age' : 'Approximate age'}><input className="input" value={f.age} onChange={set('age')} placeholder="e.g. 3 years" /></Field>
          <Field label="Gender"><select className="input" value={f.gender} onChange={set('gender')}><option value="">{lost ? 'Select' : 'Unknown'}</option><option>Male</option><option>Female</option></select></Field>
          <Field label="Colour"><input className="input" value={f.color} onChange={set('color')} /></Field>
          <Field label="Distinctive marks" hint="Optional: spots, stripes, scars, patches, or other identifying features."><input className="input" value={f.marks} onChange={set('marks')} placeholder="Scars, spots, notched ear…" /></Field>
          <Field label="Collar details"><input className="input" value={f.collar} onChange={set('collar')} placeholder="Red nylon collar with bell" /></Field>
          {lost && <Field label="Microchip ID" hint="Optional: the ID from your vet or microchip paperwork. Leave blank if your pet has no chip."><input className="input" value={f.microchip} onChange={set('microchip')} /></Field>}
          {!lost && <>
            <Field label="Animal condition"><select className="input" value={f.condition} onChange={set('condition')}>{['Healthy', 'Hungry or thirsty', 'Injured', 'Frightened', 'Needs urgent care'].map((c) => <option key={c}>{c}</option>)}</select></Field>
            <Field label="Do you currently have the pet?"><select className="input" value={f.has_pet} onChange={set('has_pet')}><option value="true">Yes, the pet is with me</option><option value="false">No, I saw it and left it</option></select></Field>
          </>}
        </div>
        <PhotoInput files={files} setFiles={setFiles} required={!registered?.photo_url} />
        <p className="text-xs text-cocoa-soft">Photos are checked by AI to confirm they show a pet. Several angles (face, side, full body) improve matching.</p>
      </div>

      <div className="card space-y-4">
        <h2 className="text-xl font-extrabold">{lost ? 'Where and when' : 'Found location and time'}</h2>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label={lost ? 'Last seen date and time' : 'Date and time found'}><input type="datetime-local" required className="input" value={f.when} max={nowLocal()} onChange={set('when')} /></Field>
          <Field label="City"><input className="input" required value={f.city} onChange={set('city')} /></Field>
          <Field label="Locality"><input className="input" required value={f.locality} onChange={set('locality')} placeholder="e.g. Koramangala 4th Block" /></Field>
          <Field label="Landmark"><input className="input" value={f.landmark} onChange={set('landmark')} placeholder="Near a park, shop or junction" /></Field>
        </div>
        <button type="button" className="btn-ghost !py-2" onClick={() => getPosition().then(setPos).catch(() => setErr('Could not read your location. Tap the map instead.'))}><Crosshair className="h-4 w-4" />Use my current location</button>
        <MapPicker value={pos} onChange={setPos} />
        <Field label="Additional description"><textarea rows={3} className="input" value={f.description} onChange={set('description')} /></Field>
      </div>

      <div className="card space-y-4">
        <h2 className="text-xl font-extrabold">{lost ? 'Owner details' : 'Finder details'}</h2>
        <p className="text-sm text-cocoa-soft">Kept private. People contact you through PetNova messages and your number is never published.</p>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Name"><input className="input" required value={f.contact_name} onChange={set('contact_name')} /></Field>
          <Field label="Phone"><input className="input" required type="tel" inputMode="tel" value={f.contact_phone} onChange={set('contact_phone')} /></Field>
        </div>
        {lost && (
          <div className="space-y-2 rounded-2xl bg-cream p-3 text-xs font-bold">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={f.allow_social_promotion} onChange={(e) => setF({ ...f, allow_social_promotion: e.target.checked })} />
              Allow PetFinder admins to generate AI rescue posters &amp; verified social media alerts for this lost pet
            </label>
            <label className="flex items-center gap-2 text-cocoa-soft">
              <input type="checkbox" checked={f.share_contact_in_campaigns} onChange={(e) => setF({ ...f, share_contact_in_campaigns: e.target.checked })} />
              Explicitly allow showing my phone number on approved rescue posters/campaigns (otherwise sightings go through private in-app messages)
            </label>
          </div>
        )}
      </div>

      {err && <p className="rounded-2xl bg-red-100 p-3 text-sm text-red-700">{err}</p>}
      <button className="btn-primary w-full" disabled={!!busy}>{busy || 'Submit report'}</button>
    </form>
  );
}
