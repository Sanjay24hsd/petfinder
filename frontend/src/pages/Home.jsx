import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Camera, Search, Sparkles, QrCode, BellRing, HeartHandshake, ShieldCheck, PawPrint } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { PetCard, Section } from '../components/Common';
import { fmtDay, placeholderImg } from '../lib/util';

const TIPS = [
  ['Microchip and tag', 'A microchip plus a QR collar tag gives finders two ways to reach you.'],
  ['Keep photos current', 'Clear face, side and full-body photos make matching far more accurate.'],
  ['Secure gates and doors', 'Most escapes happen during deliveries, fireworks and thunderstorms.'],
  ['Act in the first hour', 'Search nearby, post a report and alert neighbours straight away.'],
];

export default function Home() {
  const [stats, setStats] = useState(null);
  const [lost, setLost] = useState([]);
  const [found, setFound] = useState([]);
  const [stories, setStories] = useState([]);

  useEffect(() => {
    supabase.rpc('platform_stats').then(({ data }) => setStats(data));
    supabase.from('lost_reports').select('*').eq('status', 'approved').order('created_at', { ascending: false }).limit(3).then(({ data }) => setLost(data || []));
    supabase.from('found_reports').select('*').eq('status', 'approved').order('created_at', { ascending: false }).limit(3).then(({ data }) => setFound(data || []));
    supabase.from('reunion_stories').select('*').eq('status', 'approved').order('reunited_on', { ascending: false }).limit(3).then(({ data }) => setStories(data || []));
  }, []);

  const statItems = [
    ['Lost pets reported', stats?.lost], ['Found pets reported', stats?.found], ['Pets reunited', stats?.reunited],
    ['Verified rescue partners', stats?.rescue_orgs], ['Pets with QR tags', stats?.pets_registered],
  ];

  return (
    <>
      <section className="relative overflow-hidden bg-gradient-to-b from-sand to-cream">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-16 md:grid-cols-2 md:py-24">
          <div className="rise">
            <span className="badge bg-nova/15 text-nova-dark">Every Paw Deserves to Find Its Way Home.</span>
            <h1 className="mt-4 text-5xl font-extrabold leading-tight md:text-6xl">Lost Your Pet? Let&apos;s Bring Them Home.</h1>
            <p className="mt-5 max-w-xl text-lg text-cocoa-soft">One platform to find missing pets, report found animals and reunite families through technology and community support.</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link to="/identify" className="btn-primary"><Camera className="h-4 w-4" />Identify a Pet Using AI Camera</Link>
              <Link to="/report/lost" className="btn-ghost">Report Lost Pet</Link>
              <Link to="/found-pet" className="btn-ghost">Report Found Pet</Link>
              <Link to="/feed" className="btn-ghost"><Search className="h-4 w-4" />Community Feed</Link>
              <Link to="/scan" className="btn-ghost"><QrCode className="h-4 w-4" />Scan QR / ID</Link>
            </div>
          </div>
          <div className="relative hidden md:block">
            <div className="floaty mx-auto grid h-72 w-72 place-items-center rounded-[3rem] bg-nova text-white shadow-card"><PawPrint className="h-40 w-40" /></div>
            <div className="card absolute -bottom-4 left-4 !p-4 text-sm font-bold">📍 Alerts within 1–25 km</div>
            <div className="card absolute right-4 top-4 !p-4 text-sm font-bold">🤖 Photo matching</div>
          </div>
        </div>
      </section>

      <section className="mx-auto -mt-8 grid max-w-6xl grid-cols-2 gap-4 px-4 md:grid-cols-5">
        {statItems.map(([l, v]) => (
          <div key={l} className="card text-center !p-5">
            <p className="font-display text-3xl font-extrabold text-nova">{v ?? '–'}</p>
            <p className="text-xs font-bold text-cocoa-soft">{l}</p>
          </div>
        ))}
        <p className="col-span-full text-center text-xs text-cocoa-soft">Live counts from real reports. Demo listings are labelled and excluded from these figures.</p>
      </section>

      <Section title="Identify a Pet Using AI Camera" subtitle="Found an animal? Point your camera at it and see visually similar pets in seconds — no report is created until you choose to file one.">
        <div className="card flex flex-col items-start justify-between gap-5 bg-gradient-to-r from-sand to-white md:flex-row md:items-center">
          <div className="flex items-start gap-4">
            <span className="grid h-16 w-16 shrink-0 place-items-center rounded-3xl bg-nova text-white"><Camera className="h-8 w-8" /></span>
            <div>
              <h3 className="text-2xl font-extrabold">Scan a pet with AI</h3>
              <p className="mt-1 max-w-2xl text-sm text-cocoa-soft">Live camera preview, capture or upload, front/rear switch and a ranked visual-match dashboard. Works on phones, tablets and desktop.</p>
              <p className="mt-2 flex items-center gap-1 text-xs text-green-800"><ShieldCheck className="h-4 w-4" />Guests can identify; owner contact details stay private.</p>
            </div>
          </div>
          <Link to="/identify" className="btn-primary shrink-0">Open AI Camera →</Link>
        </div>
      </Section>

      <Section title="Recently Lost Pets" action={<Link to="/pets?kind=lost" className="font-bold text-nova">View all →</Link>}>
        <Grid items={lost} kind="lost" empty="No lost pets reported yet." />
      </Section>
      <Section title="Recently Found Pets" action={<Link to="/pets?kind=found" className="font-bold text-nova">View all →</Link>}>
        <Grid items={found} kind="found" empty="No found pets reported yet." />
      </Section>

      <Section title="Smart tools that bring pets home" subtitle="Beyond listings: matching, tags, alerts and a rescue network, all in one place.">
        <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-5">
          {[
            [Camera, 'AI Pet Camera', 'Capture or upload a photo and instantly see visually similar registered pets and lost reports.', '/identify'],
            [Sparkles, 'AI Pet Matching', 'Upload a photo and compare it with found-pet photos using CLIP image embeddings.', '/match'],
            [QrCode, 'QR Pet Identification', 'A scannable collar tag that links finders to your pet’s profile, with owner details kept private.', '/dashboard?tab=qr'],
            [BellRing, 'Nearby Pet Alerts', 'Choose a 1, 5, 10 or 25 km radius and get notified about new reports.', '/dashboard?tab=settings'],
            [HeartHandshake, 'Animal Rescue Network', 'NGOs, shelters and vets near you, with admin-verified status.', '/rescue'],
          ].map(([Icon, t, d, to]) => (
            <Link key={t} to={to} className="card transition hover:-translate-y-1">
              <Icon className="h-10 w-10 text-nova" />
              <h3 className="mt-4 text-xl font-extrabold">{t}</h3>
              <p className="mt-2 text-sm text-cocoa-soft">{d}</p>
            </Link>
          ))}
        </div>
      </Section>

      <Section title="Success Stories" action={<Link to="/stories" className="font-bold text-nova">More stories →</Link>}>
        {stories.length === 0 ? <div className="card text-center text-cocoa-soft">Reunion stories will appear here once owners share them.</div> : (
          <div className="grid gap-5 md:grid-cols-3">
            {stories.map((s) => (
              <article key={s.id} className="card !p-0 overflow-hidden">
                <img src={s.photo || placeholderImg} alt={s.pet_name} className="h-44 w-full object-cover" />
                <div className="p-5"><h3 className="font-extrabold">{s.pet_name}</h3><p className="line-clamp-3 text-sm text-cocoa-soft">{s.story}</p><p className="mt-2 text-xs">{fmtDay(s.reunited_on)} · {s.city}</p></div>
              </article>
            ))}
          </div>
        )}
      </Section>

      <Section title="Pet Safety Tips" action={<Link to="/care" className="font-bold text-nova">All guides →</Link>}>
        <div className="grid gap-5 md:grid-cols-4">
          {TIPS.map(([t, d]) => <div key={t} className="card"><ShieldCheck className="h-8 w-8 text-nova-gold" /><h3 className="mt-3 font-extrabold">{t}</h3><p className="mt-1 text-sm text-cocoa-soft">{d}</p></div>)}
        </div>
      </Section>
    </>
  );
}

function Grid({ items, kind, empty }) {
  if (!items.length) return <div className="card text-center text-cocoa-soft">{empty}</div>;
  return <div className="grid gap-6 md:grid-cols-3">{items.map((r) => <PetCard key={r.id} kind={kind} r={r} />)}</div>;
}
