import { useEffect, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { Field, PhotoInput, Spinner, Empty } from '../components/Common';
import OneClickInstagram from '../components/OneClickInstagram';
import { oneClickPromoteSuccessStory } from '../lib/socialCampaignApi';
import { isMigrationRequiredError } from '../lib/petnovaApi';
import { fmtDay, placeholderImg, SPECIES, uploadPhotos } from '../lib/util';

export default function Stories() {
  const [sp] = useSearchParams();
  const { user } = useAuth();
  const [stories, setStories] = useState(null);
  const [myReports, setMyReports] = useState([]);
  const [myStories, setMyStories] = useState([]);

  const loadMine = () => {
    if (!user) return;
    supabase.from('lost_reports').select('id,report_code,pet_name,species,city,photos,status').eq('owner_id', user.id).in('status', ['approved', 'reunited']).order('created_at', { ascending: false })
      .then(({ data }) => setMyReports(data || []));
    supabase.from('reunion_stories').select('*').eq('owner_id', user.id).order('created_at', { ascending: false })
      .then(({ data }) => setMyStories(data || []));
  };

  useEffect(() => {
    supabase.from('reunion_stories').select('*').eq('status', 'approved').order('reunited_on', { ascending: false }).then(({ data }) => setStories(data || []));
    loadMine();
  }, [user]); // eslint-disable-line

  return (
    <div className="mx-auto max-w-6xl px-4 py-12">
      <h1 className="text-4xl font-extrabold">Success Stories</h1>
      <p className="mt-2 text-cocoa-soft">Real reunions from the PetNova community &amp; @petnovasprp.</p>
      {user && <StoryForm reports={myReports} preset={sp.get('new')} user={user} onSubmitted={loadMine} />}
      {!user && <p className="mt-4 text-sm"><Link to="/login" className="font-bold text-nova">Sign in</Link> to share your own reunion story.</p>}

      {user && myStories.length > 0 && (
        <div className="mt-8 space-y-4">
          <h2 className="text-2xl font-extrabold">My submitted stories</h2>
          {myStories.map((s) => (
            <div id={`story-${s.id}`} key={s.id} className="card space-y-3 !p-4">
              <div className="flex flex-wrap gap-4">
                {s.photo && <img src={s.photo} alt={s.pet_name || 'Reunited pet'} className="h-24 w-24 rounded-2xl object-cover" />}
                <div className="min-w-0 flex-1 space-y-1 text-sm">
                  <div className="flex flex-wrap items-center gap-2"><span className="font-extrabold">{s.pet_name || s.species}</span><span className="badge bg-sand">{s.status}</span></div>
                  <p className="line-clamp-3 text-cocoa-soft">{s.story}</p>
                  {s.instagram_post_id && <p className="text-xs font-bold text-green-700">Posted on @petnovasprp · ID {s.instagram_post_id} <a className="underline" target="_blank" rel="noreferrer" href={s.instagram_published_url || 'https://www.instagram.com/petnovasprp'}>View post</a></p>}
                </div>
              </div>
              <OneClickInstagram compact story={s} onDone={loadMine} />
            </div>
          ))}
        </div>
      )}

      <div className="mt-8">
        {!stories ? <Spinner /> : stories.length === 0 ? <Empty>No approved stories yet. Mark a lost report as reunited to share yours.</Empty> : (
          <div className="grid gap-6 md:grid-cols-3">{stories.map((s) => (
            <article key={s.id} className="card !p-0 overflow-hidden">
              {s.photo ? <img src={s.photo} alt={s.pet_name} className="h-52 w-full object-cover" /> : <img src={placeholderImg} alt="" className="h-52 w-full object-cover" />}
              <div className="space-y-2 p-5">
                <div className="flex items-center gap-2"><span className="badge bg-amber-100 text-amber-700">Reunited</span>{s.is_demo && <span className="badge bg-sand">Demo</span>}</div>
                <h2 className="text-xl font-extrabold">{s.pet_name}</h2>
                <p className="text-sm text-cocoa-soft">{s.story}</p>
                <p className="text-xs font-bold">{fmtDay(s.reunited_on)} · {s.city}</p>
              </div>
            </article>))}
          </div>
        )}
      </div>
    </div>
  );
}

function StoryForm({ reports, preset, user, onSubmitted }) {
  const [sel, setSel] = useState(preset || reports[0]?.id || 'general');
  const [petName, setPetName] = useState('');
  const [species, setSpecies] = useState('Dog');
  const [city, setCity] = useState('Bengaluru');
  const [story, setStory] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [files, setFiles] = useState([]);
  const [allowSocial, setAllowSocial] = useState(true);
  const [feedbackRating, setFeedbackRating] = useState(5);
  const [msg, setMsg] = useState('');
  const [preparing, setPreparing] = useState(false);
  const [prepared, setPrepared] = useState(null);

  useEffect(() => {
    if (preset) setSel(preset);
    else if (sel === 'general' && reports.length > 0) setSel(reports[0].id);
  }, [preset, reports]); // eslint-disable-line

  const selectedReport = sel !== 'general' ? reports.find((m) => m.id === sel) || null : null;

  async function submit(e) {
    e.preventDefault();
    setMsg('');
    setPrepared(null);
    try {
      const [photo] = files.length ? await uploadPhotos(files.slice(0, 1), user.id, 'stories') : [selectedReport?.photos?.[0] || null];
      const baseRow = {
        owner_id: user.id,
        lost_report_id: selectedReport ? selectedReport.id : null,
        pet_name: selectedReport ? (selectedReport.pet_name || selectedReport.species) : (petName.trim() || species),
        species: selectedReport ? selectedReport.species : species,
        story,
        photo,
        city: selectedReport ? selectedReport.city : (city.trim() || 'Bengaluru'),
        reunited_on: date,
        status: 'pending',
      };
      let { data: saved, error } = await supabase.from('reunion_stories').insert({
        ...baseRow,
        allow_social_promotion: allowSocial,
        feedback_rating: feedbackRating,
      }).select('*').single();
      if (error && isMigrationRequiredError(error)) {
        ({ data: saved, error } = await supabase.from('reunion_stories').insert(baseRow).select('*').single());
      }
      if (error) throw error;
      setStory('');
      setPetName('');
      setFiles([]);
      onSubmitted?.();
      setMsg('Thank you! Your story will appear after a quick admin review.');

      if (allowSocial && saved) {
        setPreparing(true);
        try {
          const out = await oneClickPromoteSuccessStory({
            story: saved,
            userId: user.id,
            onProgress: () => {},
          });
          setPrepared(out);
          setMsg(out.ok
            ? 'Thank you! Your story was published on @petnovasprp.'
            : `Thank you! Your story was saved and ${out.queued ? 'queued for admin approval' : 'prepared'}. ${out.error || ''}`);
          onSubmitted?.();
        } catch (err) {
          setMsg(`Thank you! Your story was saved, but the Instagram campaign could not be prepared: ${err.message}`);
        } finally {
          setPreparing(false);
        }
      }
    } catch (err) {
      setMsg(err.message || 'Could not submit your story.');
    }
  }

  return (
    <form onSubmit={submit} className="card mt-6 space-y-4">
      <h2 className="text-xl font-extrabold">Share your reunion story or feedback</h2>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Which pet / report?">
          <select className="input" value={sel} onChange={(e) => setSel(e.target.value)}>
            {reports.map((m) => <option key={m.id} value={m.id}>{m.pet_name || m.species} ({m.report_code})</option>)}
            <option value="general">General Reunion / Platform Feedback</option>
          </select>
        </Field>
        <Field label="Reunion date"><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
      </div>
      {!selectedReport && (
        <div className="grid gap-4 md:grid-cols-3">
          <Field label="Pet name (or title) *"><input required className="input" placeholder="e.g. Bruno" value={petName} onChange={(e) => setPetName(e.target.value)} /></Field>
          <Field label="Species"><select className="input" value={species} onChange={(e) => setSpecies(e.target.value)}>{SPECIES.map((s) => <option key={s}>{s}</option>)}</select></Field>
          <Field label="City"><input className="input" value={city} onChange={(e) => setCity(e.target.value)} /></Field>
        </div>
      )}
      <Field label="Your story" hint="Your words are quoted exactly as written — nothing is invented or changed."><textarea required rows={4} className="input" value={story} onChange={(e) => setStory(e.target.value)} /></Field>
      <PhotoInput files={files} setFiles={setFiles} max={1} />
      <Field label="Feedback rating (optional)">
        <select className="input" value={feedbackRating} onChange={(e) => setFeedbackRating(Number(e.target.value))}>
          {[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n} / 5</option>)}
        </select>
      </Field>
      <label className="flex items-start gap-3 rounded-2xl bg-cream p-3 text-sm">
        <input type="checkbox" className="mt-1 h-5 w-5 accent-emerald-600" checked={allowSocial} onChange={(e) => setAllowSocial(e.target.checked)} />
        <span><b>Share my reunion story &amp; photo on PetNova&apos;s community Instagram (@petnovasprp).</b> Your words are used verbatim, and phone numbers/emails are never included. Automatic posting happens only when enabled by an admin; otherwise the post is queued for approval.</span>
      </label>
      {msg && <p className="rounded-2xl bg-sand p-3 text-sm">{msg}</p>}
      {preparing && <p className="text-sm font-bold text-emerald-700">Preparing your AI celebration poster &amp; caption…</p>}
      {prepared && (
        <div className="space-y-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-xs">
          <p className="font-bold">{prepared.ok ? 'Published on @petnovasprp.' : 'Poster & caption ready.'}</p>
          {prepared.posterUrl && <img src={prepared.posterUrl} alt="Celebration poster preview" className="h-28 w-28 rounded-xl object-cover" />}
          <p className="line-clamp-4 whitespace-pre-line">{prepared.caption}</p>
        </div>
      )}
      <button className="btn-primary" disabled={preparing}>{preparing ? 'Preparing…' : 'Submit story'}</button>
    </form>
  );
}
