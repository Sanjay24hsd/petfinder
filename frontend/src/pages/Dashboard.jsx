import { useEffect, useState, useCallback } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import QRCode from 'qrcode';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { Field, PetCard, Empty, Spinner } from '../components/Common';
import { MapPicker } from '../components/Map';
import { useToast } from '../components/Toast';
import { useNotifications } from '../lib/notifications';
import { alertsState, disableAlerts, enableAlerts } from '../lib/push';
import { useInstall } from '../lib/install';
import {
  exportUserPersonalData,
  fetchCommunityFeed,
  isMigrationRequiredError,
  listOwnerCameraMatches,
  markNotificationReadAction,
  listOwnerPetsFull,
  rotateQrCodeRpc,
} from '../lib/petnovaApi';
import { compressImage, esc, fmtDate, placeholderImg, uploadPhotos } from '../lib/util';
import { AddPetSection, MyPetsSection, PetPhotosSection } from '../components/dashboard/PetManager';
import { MyMissingPostsSection, ReportMissingSection } from '../components/dashboard/MissingReporter';
import OneClickInstagram from '../components/OneClickInstagram';
import { OwnerAiMatchesSection, OwnerFoundReportsSection } from '../components/dashboard/OwnerMatchesAndFound';
import { OwnerAiFoundMatchesSection } from '../components/dashboard/OwnerAiFoundMatches';
import CommunityFeed from './CommunityFeed';
import FoundPetReport from './FoundPetReport';

const OWNER_TABS = [
  ['overview', 'Overview'],
  ['pets', 'My Pets'],
  ['add_pet', 'Add New Pet'],
  ['photos', 'Pet Photographs'],
  ['qr', 'QR Codes'],
  ['scans', 'QR Scan History'],
  ['report_missing', 'Report Missing Pet'],
  ['missing_posts', 'My Missing Pet Posts'],
  ['found_reports', 'Found Pet Reports'],
  ['ai_found_matches', 'AI Found Pet Matches'],
  ['matches', 'AI Matches'],
  ['lost', 'Lost Reports'],
  ['stories', 'Reunion Stories'],
  ['found', 'Found Reports'],
  ['sightings', 'My Sightings'],
  ['notifications', 'Notifications'],
  ['messages', 'Messages'],
  ['privacy', 'Privacy & Data'],
  ['settings', 'Settings'],
];

const COMMUNITY_TABS = [
  ['community_overview', 'Overview'],
  ['feed', 'Community Feed'],
  ['missing_pets', 'Missing Pets'],
  ['scan_qr', 'Scan QR Code'],
  ['search_pet_id', 'Search Pet ID'],
  ['report_found', 'Report Found Pet'],
  ['my_found_reports', 'My Submitted Reports'],
  ['saved', 'Saved Pets'],
  ['notifications', 'Notifications'],
  ['messages', 'Messages'],
  ['profile', 'My Profile'],
];

const COMMUNITY_KEYS = new Set(['community_overview', 'feed', 'missing_pets', 'scan_qr', 'search_pet_id', 'report_found', 'my_found_reports', 'saved']);

export default function Dashboard() {
  const { user, profile } = useAuth();
  const [sp, setSp] = useSearchParams();
  const rawTab = sp.get('tab');

  const roles = profile?.account_roles || ['pet_owner', 'community_user'];
  const defaultRole = roles.includes('pet_owner') ? 'owner' : 'community';
  const [roleView, setRoleView] = useState(rawTab ? (COMMUNITY_KEYS.has(rawTab) ? 'community' : 'owner') : defaultRole);
  const [missingPetId, setMissingPetId] = useState('');

  useEffect(() => {
    if (rawTab) {
      setRoleView(COMMUNITY_KEYS.has(rawTab) ? 'community' : 'owner');
    }
  }, [rawTab]);

  const tab = rawTab || (roleView === 'community' ? 'community_overview' : 'overview');
  const navTabs = roleView === 'community' ? COMMUNITY_TABS : OWNER_TABS;
  const setTab = (k) => setSp({ tab: k });

  const [pets, reloadPets] = useAsync(async () => listOwnerPetsFull(user.id), [user.id]);
  const [myPosts, reloadMyPosts] = useAsync(async () => {
    try {
      const res = await fetchCommunityFeed({ mineOwnerId: user.id, limit: 30, userId: user.id });
      return res.posts;
    } catch {
      return [];
    }
  }, [user.id]);

  const [matches, reloadMatches] = useAsync(async () => {
    // Load both legacy lost->found matches and upgraded pet_id matches gracefully
    const { data, error } = await supabase
      .from('ai_matches')
      .select('*, lost:lost_reports(pet_name,species,photos), found:found_reports(id,owner_id,breed,species,photos,locality,city)')
      .order('score', { ascending: false });
    if (error) return [];
    const rows = data || [];
    // Enrich pet_id & found_pet_report_id if present
    const petIds = [...new Set(rows.map((r) => r.pet_id).filter(Boolean))];
    const fpIds = [...new Set(rows.map((r) => r.found_pet_report_id).filter(Boolean))];
    const petMap = new Map();
    const fpMap = new Map();
    if (petIds.length) {
      const { data: pRows } = await supabase.from('pets').select('id,name,photo_url,license_no').in('id', petIds);
      for (const p of pRows || []) petMap.set(p.id, p);
    }
    if (fpIds.length) {
      const { data: fRows } = await supabase.from('found_pet_reports').select('id,finder_id,found_location,city,photo_urls,report_code').in('id', fpIds);
      for (const fp of fRows || []) fpMap.set(fp.id, fp);
    }
    return rows.map((m) => ({
      ...m,
      pet: m.pet_id ? petMap.get(m.pet_id) : null,
      found_pet: m.found_pet_report_id ? fpMap.get(m.found_pet_report_id) : null,
    }));
  }, [user.id]);

  const [cameraMatches, reloadCameraMatches] = useAsync(async () => {
    try { return await listOwnerCameraMatches(user.id); } catch { return []; }
  }, [user.id]);

  const [ownerFoundReports, reloadOwnerFound] = useAsync(async () => {
    const { data, error } = await supabase
      .from('found_pet_reports')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(50);
    if (error) return [];
    const myPetIds = new Set((pets || []).map((p) => p.id));
    const matchedFpIds = new Set((matches || []).map((m) => m.found_pet_report_id).filter(Boolean));
    return (data || []).filter((r) => (r.pet_id && myPetIds.has(r.pet_id)) || matchedFpIds.has(r.id));
  }, [pets, matches]);

  const reloadAll = () => {
    reloadPets();
    reloadMyPosts();
    reloadMatches();
    reloadCameraMatches();
    reloadOwnerFound();
  };

  const startReportMissing = (pid) => {
    setMissingPetId(pid);
    setTab('report_missing');
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-10">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl bg-white p-3 shadow-card">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => { setRoleView('owner'); setTab('overview'); }}
            className={`rounded-full px-4 py-2 text-sm font-bold transition ${roleView === 'owner' ? 'bg-nova text-white' : 'bg-cream text-cocoa hover:text-nova'}`}
          >
            Pet Owner Dashboard
          </button>
          <button
            type="button"
            onClick={() => { setRoleView('community'); setTab('community_overview'); }}
            className={`rounded-full px-4 py-2 text-sm font-bold transition ${roleView === 'community' ? 'bg-nova text-white' : 'bg-cream text-cocoa hover:text-nova'}`}
          >
            Community User Dashboard
          </button>
        </div>
        <Link to="/feed" className="btn-ghost !px-4 !py-1.5 text-xs">Open Full Community Feed →</Link>
      </div>

      <div className="grid gap-8 md:grid-cols-[230px_1fr]">
        <nav className="flex gap-2 overflow-x-auto md:flex-col md:overflow-visible">
          {navTabs.map(([k, t]) => (
            <button
              key={k}
              onClick={() => setTab(k)}
              className={`whitespace-nowrap rounded-full px-4 py-2 text-left text-sm font-bold ${
                tab === k ? 'bg-nova text-white' : 'bg-white hover:text-nova'
              }`}
            >
              {t}
            </button>
          ))}
        </nav>

        <div className="min-w-0">
          {{
            overview: <OwnerOverview pets={pets} matches={matches} onNavigate={setTab} />,
            pets: <MyPetsSection pets={pets} reload={reloadAll} onReportMissing={startReportMissing} onGoAdd={() => setTab('add_pet')} />,
            add_pet: <AddPetSection onCreated={() => { reloadPets(); setTab('pets'); }} />,
            photos: <PetPhotosSection pets={pets} reload={reloadPets} />,
            qr: <Qr />,
            scans: <Scans />,
            report_missing: <ReportMissingSection pets={pets} preselectedPetId={missingPetId} onPublished={reloadAll} />,
            missing_posts: <MyMissingPostsSection posts={myPosts} reload={reloadAll} onReportNew={() => setTab('report_missing')} />,
            found_reports: <OwnerFoundReportsSection reports={ownerFoundReports} />,
            matches: <OwnerAiMatchesSection matches={matches} reload={reloadAll} />,
            ai_found_matches: <OwnerAiFoundMatchesSection matches={cameraMatches} reload={reloadAll} />,
            lost: <Reports kind="lost" />,
            stories: <MyStoriesSection />,
            found: <Reports kind="found" />,
            sightings: <Sightings />,
            notifications: <Notifs />,
            messages: <Messages />,
            privacy: <Privacy />,
            settings: <Settings />,

            community_overview: <CommunityOverview onNavigate={setTab} />,
            feed: <CommunityFeed embedded />,
            missing_pets: <CommunityMissingList />,
            scan_qr: <FoundPetReport defaultTab="qr" embedded />,
            search_pet_id: <FoundPetReport defaultTab="pet_id" embedded />,
            report_found: <FoundPetReport defaultTab="found_form" embedded />,
            my_found_reports: <MySubmittedFoundReports />,
            saved: <Saved />,
            profile: <Profile />,
          }[tab] || <OwnerOverview pets={pets} matches={matches} onNavigate={setTab} />}
        </div>
      </div>
    </div>
  );
}

const H = ({ children }) => <h1 className="mb-6 text-3xl font-extrabold">{children}</h1>;

function useRows(fn, deps = []) {
  const [rows, setRows] = useState(null);
  const reload = useCallback(() => fn().then(({ data }) => setRows(data || [])), deps); // eslint-disable-line
  useEffect(() => { reload(); }, [reload]);
  return [rows, reload];
}

function useAsync(fn, deps = []) {
  const [rows, setRows] = useState(null);
  const reload = useCallback(() => fn().then(setRows).catch(() => setRows([])), deps); // eslint-disable-line
  useEffect(() => { reload(); }, [reload]);
  return [rows, reload];
}

function OwnerOverview({ pets, matches, onNavigate }) {
  const { user, profile } = useAuth();
  const [scanCount, setScanCount] = useState(0);
  const [activeReports, setActiveReports] = useState(0);

  useEffect(() => {
    supabase.from('qr_scans').select('id', { count: 'exact', head: true }).then(({ count }) => setScanCount(count || 0));
    supabase.from('lost_reports').select('id', { count: 'exact', head: true }).eq('owner_id', user.id).eq('status', 'approved').then(({ count }) => setActiveReports(count || 0));
  }, [user.id]);

  const list = pets || [];
  const cards = [
    ['Total Registered Pets', list.length, 'pets'],
    ['Missing Pets', list.filter((p) => p.status === 'missing').length, 'missing_posts'],
    ['Found / Reunited Pets', list.filter((p) => p.status === 'found_reunited').length, 'missing_posts'],
    ['Active Reports', activeReports, 'lost'],
    ['Potential AI Matches', (matches || []).filter((m) => (m.review_status || 'pending_review') === 'pending_review').length, 'matches'],
    ['Total QR Scans', scanCount, 'scans'],
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-extrabold">Welcome, {profile?.full_name || 'Pet Owner'}</h1>
        <p className="text-sm text-cocoa-soft">Pet Owner Dashboard — register pets, manage QR tags, report missing pets, and verify AI matches.</p>
      </div>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
        {cards.map(([label, val, targetTab]) => (
          <button key={label} type="button" onClick={() => onNavigate(targetTab)} className="card text-left transition hover:-translate-y-0.5">
            <p className="font-display text-3xl font-extrabold text-nova">{val}</p>
            <p className="mt-1 text-xs font-bold text-cocoa-soft">{label}</p>
          </button>
        ))}
      </div>
      <div className="card flex flex-wrap gap-3">
        <button type="button" onClick={() => onNavigate('add_pet')} className="btn-primary text-sm">+ Add New Pet</button>
        <button type="button" onClick={() => onNavigate('report_missing')} className="btn !bg-red-600 text-sm text-white">REPORT MY PET MISSING</button>
        <button type="button" onClick={() => onNavigate('qr')} className="btn-ghost text-sm">Manage QR Codes</button>
        <button type="button" onClick={() => onNavigate('matches')} className="btn-ghost text-sm">Verify AI Matches</button>
      </div>
    </div>
  );
}

function CommunityOverview({ onNavigate }) {
  const { user, profile } = useAuth();
  const [stats, setStats] = useState({ missing: 0, mine: 0, recoveries: 0, recent: 0 });

  useEffect(() => {
    (async () => {
      const [mRes, fRes, rRes] = await Promise.all([
        supabase.from('lost_reports').select('id', { count: 'exact', head: true }).eq('status', 'approved'),
        supabase.from('found_reports').select('id', { count: 'exact', head: true }).eq('owner_id', user.id),
        supabase.from('lost_reports').select('id', { count: 'exact', head: true }).eq('status', 'reunited'),
      ]);
      const since = new Date(Date.now() - 7 * 86400000).toISOString();
      const recRes = await supabase.from('found_reports').select('id', { count: 'exact', head: true }).gte('created_at', since);
      setStats({
        missing: mRes.count || 0,
        mine: fRes.count || 0,
        recoveries: rRes.count || 0,
        recent: recRes.count || 0,
      });
    })();
  }, [user.id]);

  const cards = [
    ['Missing Pets in Community', stats.missing, 'feed'],
    ['Found Reports Submitted', stats.mine, 'my_found_reports'],
    ['Successful Recoveries', stats.recoveries, 'feed'],
    ['Community Activity (7d)', stats.recent, 'missing_pets'],
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-extrabold">Community Finder Hub, {profile?.full_name || 'Friend'}</h1>
        <p className="text-sm text-cocoa-soft">Scan QR tags, look up License IDs, and help reunite missing pets.</p>
      </div>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {cards.map(([label, val, targetTab]) => (
          <button key={label} type="button" onClick={() => onNavigate(targetTab)} className="card text-left transition hover:-translate-y-0.5">
            <p className="font-display text-3xl font-extrabold text-nova">{val}</p>
            <p className="mt-1 text-xs font-bold text-cocoa-soft">{label}</p>
          </button>
        ))}
      </div>
      <div className="card flex flex-wrap gap-3">
        <button type="button" onClick={() => onNavigate('scan_qr')} className="btn-primary text-sm">Scan QR Code</button>
        <button type="button" onClick={() => onNavigate('search_pet_id')} className="btn-ghost text-sm">Search Pet ID</button>
        <button type="button" onClick={() => onNavigate('report_found')} className="btn-ghost text-sm">Report Found Pet</button>
        <button type="button" onClick={() => onNavigate('feed')} className="btn-ghost text-sm">Browse Community Feed</button>
      </div>
    </div>
  );
}

function CommunityMissingList() {
  const [rows] = useRows(() => supabase.from('lost_reports').select('*').eq('status', 'approved').order('created_at', { ascending: false }).limit(24));
  if (!rows) return <Spinner />;
  return (
    <div className="space-y-4">
      <H>Active Missing Pets</H>
      {rows.length === 0 ? <Empty>No active missing pets reported.</Empty> : (
        <div className="grid gap-4 md:grid-cols-2">
          {rows.map((r) => <PetCard key={r.id} kind="lost" r={r} />)}
        </div>
      )}
    </div>
  );
}

function MySubmittedFoundReports() {
  const { user } = useAuth();
  const [rows] = useAsync(async () => {
    const { data, error } = await supabase.from('found_pet_reports').select('*').eq('finder_id', user.id).order('created_at', { ascending: false });
    if (!error && data?.length) return data;
    const { data: legacy } = await supabase.from('found_reports').select('*').eq('owner_id', user.id).order('created_at', { ascending: false });
    return (legacy || []).map((x) => ({
      ...x,
      found_location: x.locality || x.city,
      photo_urls: x.photos || [],
    }));
  }, [user.id]);

  if (!rows) return <Spinner />;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <H>My Submitted Found Reports</H>
        <Link to="/found-pet" className="btn-primary !px-4 !py-2 text-xs">+ Report Found Pet</Link>
      </div>
      {rows.length === 0 ? <Empty>You have not submitted any found-pet reports yet.</Empty> : (
        <div className="space-y-3">
          {rows.map((r) => (
            <div key={r.id} className="card flex flex-wrap gap-4 !p-4">
              <img src={r.photo_urls?.[0] || placeholderImg} alt="" className="h-20 w-20 rounded-2xl object-cover" />
              <div className="flex-1 space-y-1 text-sm">
                <div className="flex items-center gap-2">
                  <span className="badge bg-sand">{r.report_code}</span>
                  <span className="badge bg-amber-100 text-amber-800">{r.status}</span>
                </div>
                <p className="font-extrabold">{r.species} {r.breed_guess && `· ${r.breed_guess}`}</p>
                <p className="text-xs text-cocoa-soft">{r.found_location}, {r.city} · {fmtDate(r.found_at)}</p>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Profile() {
  const { user, profile, refreshProfile } = useAuth();
  const [f, setF] = useState({
    full_name: profile?.full_name || '',
    phone: profile?.phone || '',
    city: profile?.city || '',
    location: profile?.location || profile?.city || '',
  });
  const [avatarFile, setAvatarFile] = useState(null);
  const [msg, setMsg] = useState('');

  async function save(e) {
    e.preventDefault();
    setMsg('');
    try {
      let avatar_url = profile?.avatar_url || null;
      if (avatarFile) {
        const prepared = await compressImage(avatarFile, 512, 0.85);
        const [url] = await uploadPhotos([prepared], user.id, 'avatars');
        avatar_url = url;
      }
      let { error } = await supabase.from('profiles').update({ ...f, avatar_url }).eq('id', user.id);
      if (error && isMigrationRequiredError(error)) {
        const retry = await supabase.from('profiles').update({ full_name: f.full_name, phone: f.phone, city: f.city }).eq('id', user.id);
        error = retry.error;
      }
      setMsg(error ? error.message : 'Saved.');
      setAvatarFile(null);
      refreshProfile();
    } catch (err) {
      setMsg(err.message);
    }
  }

  return (
    <>
      <H>My Profile</H>
      <form onSubmit={save} className="card max-w-lg space-y-4">
        {profile?.avatar_url && <img src={profile.avatar_url} alt="Avatar" className="h-20 w-20 rounded-full object-cover" />}
        <Field label="Email"><input className="input" disabled value={user.email} /></Field>
        <Field label="Full name"><input className="input" value={f.full_name} onChange={(e) => setF({ ...f, full_name: e.target.value })} /></Field>
        <Field label="Phone" hint="Private"><input className="input" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="Location / City"><input className="input" value={f.location} onChange={(e) => setF({ ...f, location: e.target.value, city: e.target.value })} /></Field>
        <Field label="Profile photograph (optional)"><input type="file" accept="image/*" className="input" onChange={(e) => setAvatarFile(e.target.files?.[0] || null)} /></Field>
        {msg && <p className="text-sm">{msg}</p>}
        <button className="btn-primary">Save profile</button>
      </form>
    </>
  );
}

function Reports({ kind }) {
  const { user } = useAuth();
  const table = kind === 'lost' ? 'lost_reports' : 'found_reports';
  const [rows, reload] = useRows(() => supabase.from(table).select('*').eq('owner_id', user.id).order('created_at', { ascending: false }), [kind]);
  const [edit, setEdit] = useState(null);
  async function save(e) { e.preventDefault(); const { id, description, marks, collar } = edit; await supabase.from(table).update({ description, marks, collar }).eq('id', id); setEdit(null); reload(); }
  return <><H>My {kind === 'lost' ? 'Lost' : 'Found'} Reports</H>
    <Link to={`/report/${kind}`} className="btn-primary mb-6">+ New report</Link>
    {!rows ? <Spinner /> : rows.length === 0 ? <Empty>No reports yet.</Empty> : <div className="space-y-4">{rows.map((r) => (
      <div key={r.id}><PetCard kind={kind} r={r} layout="list" />
        <div className="mt-2 flex gap-4 text-sm font-bold"><span>Status: {r.status}</span><button className="text-nova" onClick={() => setEdit(r)}>Edit</button>
          <button className="text-red-600" onClick={async () => { if (confirm('Delete this report?')) { await supabase.from(table).delete().eq('id', r.id); reload(); } }}>Delete</button></div>
        {kind === 'lost' && ['approved', 'reunited'].includes(r.status) && (
          <div className="mt-3"><OneClickInstagram compact report={r} /></div>
        )}</div>))}</div>}
    {edit && <form onSubmit={save} className="card fixed inset-x-4 top-24 z-50 mx-auto max-w-lg space-y-3 shadow-2xl"><h2 className="font-extrabold">Edit {edit.report_code}</h2>
      <Field label="Identification marks"><input className="input" value={edit.marks || ''} onChange={(e) => setEdit({ ...edit, marks: e.target.value })} /></Field>
      <Field label="Collar"><input className="input" value={edit.collar || ''} onChange={(e) => setEdit({ ...edit, collar: e.target.value })} /></Field>
      <Field label="Description"><textarea rows={3} className="input" value={edit.description || ''} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></Field>
      <div className="flex gap-3"><button className="btn-primary">Save</button><button type="button" className="btn-ghost" onClick={() => setEdit(null)}>Cancel</button></div></form>}</>;
}

function MyStoriesSection() {
  const { user } = useAuth();
  const [rows, reload] = useRows(() => supabase.from('reunion_stories').select('*').eq('owner_id', user.id).order('created_at', { ascending: false }), [user.id]);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <H>My Reunion Stories</H>
          <p className="text-sm text-cocoa-soft">Celebrate your pet&apos;s safe return and share it with the PetNova community.</p>
        </div>
        <Link to="/stories" className="btn-primary !px-4 !py-2 text-xs">+ Share a success story</Link>
      </div>
      {!rows ? <Spinner /> : rows.length === 0 ? <Empty>You have not shared a reunion story yet.</Empty> : (
        <div className="space-y-4">{rows.map((s) => (
          <div key={s.id} className="card space-y-3 !p-4">
            <div className="flex flex-wrap gap-4">
              {s.photo && <img src={s.photo} alt={s.pet_name || 'Reunited pet'} className="h-24 w-24 rounded-2xl object-cover" />}
              <div className="min-w-0 flex-1 space-y-1 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-extrabold">{s.pet_name || s.species}</span>
                  <span className={`badge ${s.status === 'approved' ? 'bg-green-100 text-green-700' : s.status === 'rejected' ? 'bg-red-100 text-red-700' : 'bg-amber-100 text-amber-700'}`}>{s.status}</span>
                  {s.allow_social_promotion && <span className="badge bg-sand">Instagram sharing enabled</span>}
                </div>
                <p className="line-clamp-3 text-cocoa-soft">{s.story}</p>
                {s.instagram_post_id && (
                  <p className="text-xs font-bold text-green-700">
                    Posted on @petnovasprp · ID {s.instagram_post_id}
                    {s.instagram_published_url && <a className="ml-2 underline" target="_blank" rel="noreferrer" href={s.instagram_published_url}>View post</a>}
                  </p>
                )}
              </div>
            </div>
            <OneClickInstagram compact story={s} onDone={reload} />
          </div>
        ))}</div>
      )}
    </div>
  );
}

function Sightings() {
  const { user } = useAuth();
  const [rows, reload] = useRows(() => supabase.from('sightings').select('*').eq('reporter_id', user.id).order('seen_at', { ascending: false }));
  return <><H>My Sightings</H>{!rows ? <Spinner /> : rows.length === 0 ? <Empty>You have not reported any sightings.</Empty> : <div className="space-y-3">{rows.map((s) => <div key={s.id} className="card flex items-center justify-between !p-4"><div><p className="font-bold">{fmtDate(s.seen_at)}</p><p className="text-sm text-cocoa-soft">{s.description}</p></div><div className="flex gap-3 text-sm font-bold">{s.lost_report_id && <Link className="text-nova" to={`/pets/lost/${s.lost_report_id}`}>View report</Link>}<button className="text-red-600" onClick={async () => { await supabase.from('sightings').delete().eq('id', s.id); reload(); }}>Delete</button></div></div>)}</div>}</>;
}

function Qr() {
  const [rows, reload] = useRows(() => supabase.from('qr_codes').select('*, pet:pets(name,species,breed,photo_url,license_no)').order('created_at', { ascending: false }));
  return <><H>My QR Codes</H><p className="mb-4 text-sm text-cocoa-soft">Print the card and attach the tag to your pet&apos;s collar. Scanning opens a privacy-safe page; owner phone &amp; address are never shown. Rotate anytime to revoke an old tag.</p>
    {!rows ? <Spinner /> : rows.length === 0 ? <Empty>Register a pet to create its QR tag.</Empty> : <div className="grid gap-5 md:grid-cols-2">{rows.map((q) => <QrCard key={q.id} q={q} onReload={reload} />)}</div>}</>;
}

function QrCard({ q, onReload }) {
  const toast = useToast();
  const [src, setSrc] = useState('');
  const url = `${window.location.origin}/pet/identify/${q.code}`;
  useEffect(() => { QRCode.toDataURL(url, { width: 512, margin: 2, color: { dark: '#3E2723', light: '#FFFFFF' } }).then(setSrc); }, [url]);
  const toggle = async () => { await supabase.from('qr_codes').update({ active: !q.active }).eq('id', q.id); onReload(); };
  const rotate = async () => {
    try {
      await rotateQrCodeRpc(q.id);
      toast('QR token rotated! Old token is now revoked.', { type: 'success' });
      onReload();
    } catch (e) {
      toast(e.message, { type: 'error' });
    }
  };
  const print = () => {
    const w = window.open('', '_blank');
    w.document.write(`<html><body style="font-family:sans-serif;display:grid;place-items:center;height:100vh"><div style="border:3px solid #F97316;border-radius:24px;padding:24px;width:340px;text-align:center"><h2 style="margin:0">PetNova</h2><p>If found, please scan</p><img src="${src}" width="240"/><h1 style="margin:8px 0">${esc(q.pet?.name)}</h1><p style="font-family:monospace;font-weight:bold;margin:0">${esc(q.pet?.license_no)}</p><p style="font-size:12px">${esc(url)}</p></div><script>onload=()=>print()<\/script></body></html>`);
    w.document.close();
  };
  return (
    <div className="card space-y-3 text-center">
      <p className="text-xl font-extrabold">{q.pet?.name} <span className={`badge ${q.active ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-600'}`}>{q.active ? 'Active' : 'Revoked'}</span></p>
      <p className="font-mono text-xs font-bold text-nova">{q.pet?.license_no}</p>
      {src && <img src={src} alt={`QR for ${q.pet?.name}`} className="mx-auto h-48 w-48" />}
      <p className="break-all text-xs text-cocoa-soft">{url}</p>
      <div className="flex flex-wrap justify-center gap-2">
        <a download={`petnova-${q.pet?.name}.png`} href={src} className="btn-ghost !px-3 !py-2 text-xs">Download</a>
        <button onClick={print} className="btn-ghost !px-3 !py-2 text-xs">Print ID card</button>
        <button onClick={rotate} className="btn-primary !px-3 !py-2 text-xs">Rotate Token</button>
        <button onClick={toggle} className="btn-ghost !px-3 !py-2 text-xs">{q.active ? 'Deactivate' : 'Activate'}</button>
      </div>
    </div>
  );
}

function Scans() {
  const [rows] = useRows(() => supabase.from('qr_scans').select('*, qr:qr_codes(pet:pets(name))').order('scanned_at', { ascending: false }).limit(100));
  return <><H>QR Scan History</H>{!rows ? <Spinner /> : rows.length === 0 ? <Empty>No scans yet.</Empty> : <div className="space-y-3">{rows.map((s) => (
    <div key={s.id} className="card flex flex-wrap gap-3 !p-4">
      {s.photo_urls?.[0] && <img src={s.photo_urls[0]} alt="" className="h-16 w-16 rounded-2xl object-cover" />}
      <div className="flex-1">
        <p className="font-bold">{s.qr?.pet?.name} · {fmtDate(s.scanned_at)}</p>
        {s.location_text && <p className="text-xs text-cocoa-soft">Location: {s.location_text}</p>}
        {s.note && <p className="text-sm">&ldquo;{s.note}&rdquo; {s.finder_name && `– ${s.finder_name}`}{s.finder_phone && ` (${s.finder_phone})`}</p>}
        {s.lat != null && <a className="text-sm font-bold text-nova" target="_blank" rel="noreferrer" href={`https://www.openstreetmap.org/?mlat=${s.lat}&mlon=${s.lng}#map=16/${s.lat}/${s.lng}`}>View scan location</a>}
      </div>
    </div>))}</div>}</>;
}

function Notifs() {
  const { user } = useAuth();
  const { unread, refresh } = useNotifications();
  const [rows, reload] = useRows(() => supabase.from('notifications').select('*').order('created_at', { ascending: false }).limit(100));
  useEffect(() => { reload(); }, [unread, reload]);
  const open = async (n) => {
    try { await markNotificationReadAction(n.id); }
    catch { await supabase.from('notifications').update({ read: true }).eq('id', n.id); }
    reload(); refresh();
  };
  return <><H>Notifications</H><button className="mb-4 text-sm font-bold text-nova" onClick={async () => { await supabase.from('notifications').update({ read: true }).eq('user_id', user.id).eq('read', false); reload(); refresh(); }}>Mark all read</button>
    {!rows ? <Spinner /> : rows.length === 0 ? <Empty>You are all caught up.</Empty> : <div className="space-y-3">{rows.map((n) => <Link key={n.id} to={n.link || '#'} onClick={() => open(n)} className={`card flex gap-3 !p-4 ${n.read ? 'opacity-60' : 'border-l-4 border-nova'}`}>{n.photo_url && <img src={n.photo_url} alt="" className="h-16 w-16 shrink-0 rounded-2xl object-cover" />}<div><p className="font-extrabold">{n.title}</p><p className="text-sm text-cocoa-soft">{n.body}</p><p className="mt-1 text-xs">{fmtDate(n.created_at)}{n.delivery_status ? ` · ${n.delivery_status}` : ''}</p></div></Link>)}</div>}</>;
}

function Messages() {
  const { user } = useAuth();
  const [rows, reload] = useRows(() => supabase.from('messages').select('*').or(`to_user.eq.${user.id},from_user.eq.${user.id}`).order('created_at', { ascending: false }).limit(100));
  const [reply, setReply] = useState({});
  return <><H>Messages</H>{!rows ? <Spinner /> : rows.length === 0 ? <Empty>No messages yet.</Empty> : <div className="space-y-3">{rows.map((m) => {
    const incoming = m.to_user === user.id;
    return <div key={m.id} className={`card !p-4 ${incoming ? '' : 'bg-sand'}`}><p className="text-xs font-bold text-cocoa-soft">{incoming ? 'Received' : 'Sent'} · {fmtDate(m.created_at)}</p><p>{m.body}</p>
      {m.kind && m.report_id && <Link className="text-sm font-bold text-nova" to={`/pets/${m.kind}/${m.report_id}`}>View report</Link>}
      {incoming && <form className="mt-2 flex gap-2" onSubmit={async (e) => { e.preventDefault(); await supabase.from('messages').insert({ from_user: user.id, to_user: m.from_user, kind: m.kind, report_id: m.report_id, body: reply[m.id] }); setReply({ ...reply, [m.id]: '' }); reload(); }}>
        <input className="input" required placeholder="Reply…" value={reply[m.id] || ''} onChange={(e) => setReply({ ...reply, [m.id]: e.target.value })} /><button className="btn-primary !px-4">Send</button></form>}</div>; })}</div>}</>;
}

function Saved() {
  const [items, setItems] = useState(null);
  useEffect(() => { (async () => {
    const { data } = await supabase.from('saved_pets').select('*');
    const out = [];
    for (const s of data || []) { const { data: r } = await supabase.from(s.kind === 'lost' ? 'lost_reports' : 'found_reports').select('*').eq('id', s.report_id).maybeSingle(); if (r) out.push({ kind: s.kind, r }); }
    setItems(out);
  })(); }, []);
  return <><H>Saved Pets</H>{!items ? <Spinner /> : items.length === 0 ? <Empty>Tap &ldquo;Save&rdquo; on any pet page to keep it here.</Empty> : <div className="grid gap-5 md:grid-cols-2">{items.map((i) => <PetCard key={i.r.id} kind={i.kind} r={i.r} />)}</div>}</>;
}

function Privacy() {
  const { user, signOut } = useAuth();
  const [settings, setSettings] = useState(null);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    supabase
      .from('privacy_settings')
      .select('*')
      .eq('user_id', user.id)
      .maybeSingle()
      .then(({ data }) => {
        setSettings(
          data || {
            allow_nearby_alerts: true,
            allow_ai_matching: true,
            allow_rescue_contact: true,
            show_first_name_on_qr: true,
          }
        );
      });
  }, [user.id]);

  async function toggleSetting(key, val) {
    const next = { ...settings, [key]: val };
    setSettings(next);
    const { error } = await supabase.from('privacy_settings').upsert({ user_id: user.id, ...next }, { onConflict: 'user_id' });
    setMsg(error ? error.message : 'Privacy preference updated.');
  }

  async function downloadExport() {
    try {
      const exp = await exportUserPersonalData(user.id, user.email);
      const blob = new Blob([JSON.stringify(exp, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `petnova-personal-data-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setMsg(e.message);
    }
  }

  async function requestDeletion() {
    if (!confirm('Submit an account erasure request and sign out?')) return;
    const { error } = await supabase.from('data_deletion_requests').insert({
      user_id: user.id,
      reason: 'User requested via Privacy & Data Dashboard',
    });
    if (error) return setMsg(error.message);
    await signOut();
  }

  if (!settings) return <Spinner />;
  return (
    <>
      <H>Privacy &amp; Data Rights</H>
      <div className="space-y-6">
        <div className="card space-y-3">
          <h2 className="text-xl font-extrabold">Privacy Preferences</h2>
          {[
            ['allow_nearby_alerts', 'Receive nearby lost/found pet alerts'],
            ['allow_ai_matching', 'Include my pets and reports in AI photo matching'],
            ['allow_rescue_contact', 'Allow verified rescue orgs to contact me during emergencies'],
            ['show_first_name_on_qr', 'Show my first name on public QR tag pages'],
          ].map(([k, label]) => (
            <label key={k} className="flex items-center gap-3 text-sm">
              <input type="checkbox" checked={Boolean(settings[k])} onChange={(e) => toggleSetting(k, e.target.checked)} />
              <span>{label}</span>
            </label>
          ))}
        </div>
        <div className="card space-y-3">
          <h2 className="text-xl font-extrabold">Your Data Rights</h2>
          <p className="text-sm text-cocoa-soft">Export all personal information stored in PetNova, or submit a formal data deletion request.</p>
          <div className="flex flex-wrap gap-3">
            <button onClick={downloadExport} className="btn-ghost">Export my data (JSON)</button>
            <button onClick={requestDeletion} className="btn !bg-red-600 text-white">Request account deletion</button>
          </div>
          {msg && <p className="text-sm">{msg}</p>}
        </div>
      </div>
    </>
  );
}

function Settings() {
  const { user, profile, refreshProfile, signOut } = useAuth();
  const toast = useToast();
  const { standalone, isIOS, canInstall, install } = useInstall();
  const [radius, setRadius] = useState(profile?.alert_radius_km || 5);
  const [broadcast, setBroadcast] = useState(profile?.broadcast_alerts ?? true);
  const [pos, setPos] = useState(profile?.lat ? [profile.lat, profile.lng] : null);
  const [alerts, setAlerts] = useState('off');
  const [msg, setMsg] = useState('');
  useEffect(() => { alertsState().then(setAlerts); }, []);

  async function save() {
    const { error } = await supabase.from('profiles').update({ alert_radius_km: radius, broadcast_alerts: broadcast, lat: pos?.[0] ?? null, lng: pos?.[1] ?? null }).eq('id', user.id);
    setMsg(error ? error.message : 'Alert settings saved.'); refreshProfile();
  }
  async function turnOn() {
    try { const mode = await enableAlerts(user.id); setAlerts('on'); toast(mode === 'push' ? 'Phone alerts are on, even when PetNova is closed.' : 'Alerts are on while PetNova is open in your browser.', { type: 'success' }); }
    catch (x) { toast(x.message, { type: 'error' }); alertsState().then(setAlerts); }
  }
  async function turnOff() { await disableAlerts(); toast('Phone alerts turned off for this device.'); setAlerts('off'); }

  return <><H>Account Settings</H>
    <div className="max-w-xl space-y-6">
      <div className="card space-y-3">
        <h2 className="font-extrabold">📱 Phone notifications &amp; app</h2>
        <p className="text-sm text-cocoa-soft">Get an alert on this phone when a pet is reported lost nearby, a match is found for your pet, or someone scans your pet&apos;s tag.</p>
        {alerts === 'unsupported' && <p className="rounded-2xl bg-sand p-3 text-sm">This browser cannot show notifications. On iPhone, first add PetNova to your Home Screen (Share, then Add to Home Screen), then open it from there.</p>}
        {alerts === 'denied' && <p className="rounded-2xl bg-sand p-3 text-sm">Notifications are blocked for this site. Allow them in your browser or phone settings, then come back.</p>}
        {alerts === 'off' && <button className="btn-primary" onClick={turnOn}>Enable alerts on this device</button>}
        {alerts === 'on' && <div className="flex items-center gap-3"><span className="badge bg-green-100 text-green-700">Alerts on</span><button className="text-sm font-bold text-nova" onClick={turnOff}>Turn off</button></div>}
        {!standalone && canInstall && <button className="btn-ghost" onClick={install}>Install PetNova on your home screen</button>}
        {!standalone && !canInstall && isIOS && <p className="text-sm text-cocoa-soft">To install on iPhone: tap Share, then <b>Add to Home Screen</b>.</p>}
        {standalone && <p className="text-sm text-cocoa-soft">✓ Installed as an app.</p>}
      </div>
      <div className="card space-y-4">
        <h2 className="font-extrabold">Nearby pet alerts</h2>
        <p className="text-sm text-cocoa-soft">Pick an approximate area, such as your neighbourhood centre. You will be notified about new lost and found reports inside the radius.</p>
        <Field label="Alert radius"><select className="input" value={radius} onChange={(e) => setRadius(Number(e.target.value))}>{[1, 5, 10, 25].map((r) => <option key={r} value={r}>{r} km</option>)}</select></Field>
        <MapPicker value={pos} onChange={setPos} height={240} />
        <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-1 h-5 w-5 accent-orange-500" checked={broadcast} onChange={(e) => setBroadcast(e.target.checked)} />
          <span><b>Community alerts.</b> When AI finds no match for a new lost or found report, alert me too so I can help look. Applies to the whole city, not just my radius.</span></label>
        {msg && <p className="text-sm">{msg}</p>}<div className="flex gap-3"><button className="btn-primary" onClick={save}>Save</button><button className="btn-ghost" onClick={signOut}>Sign out</button></div>
      </div>
    </div></>;
}
