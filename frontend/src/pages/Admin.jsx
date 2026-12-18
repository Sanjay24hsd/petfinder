import { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, PieChart, Pie, Cell, CartesianGrid } from 'recharts';
import { supabase } from '../lib/supabase';
import { Spinner, Empty } from '../components/Common';
import SocialMediaManager from '../components/admin/SocialMediaManager';
import { adminApproveAndPostStory } from '../lib/socialCampaignApi';
import { fmtDate, fmtDay } from '../lib/util';

const TABS = ['Overview', 'Social Media Campaigns', 'Reports', 'Users', 'Rescue orgs', 'Emergencies', 'Stories', 'AI matching', 'Moderation & Audits'];
const COLORS = ['#F97316', '#E8A317', '#3E2723', '#16A34A', '#2563EB'];

export default function Admin() {
  const [tab, setTab] = useState('Overview');
  return (
    <div className="mx-auto max-w-6xl px-4 py-12">
      <h1 className="text-4xl font-extrabold">Admin Dashboard</h1>
      <div className="my-6 flex flex-wrap gap-2">{TABS.map((t) => <button key={t} onClick={() => setTab(t)} className={`rounded-full px-4 py-2 text-sm font-bold ${tab === t ? 'bg-nova text-white' : 'bg-white'}`}>{t}</button>)}</div>
      {{ Overview: <Overview />, 'Social Media Campaigns': <SocialMediaManager />, Reports: <Reports />, Users: <Users />, 'Rescue orgs': <Orgs />, Emergencies: <Emergencies />, Stories: <Stories />, 'AI matching': <AiMatching />, 'Moderation & Audits': <ModerationAndAudits /> }[tab]}
    </div>
  );
}

function useQuery(fn) {
  const [rows, setRows] = useState(null);
  const reload = useCallback(() => fn().then(({ data }) => setRows(data || [])), []); // eslint-disable-line
  useEffect(() => { reload(); }, [reload]);
  return [rows, reload];
}

const byDay = (rows, key) => {
  const m = {};
  rows.forEach((r) => { const d = (r[key] || '').slice(0, 10); m[d] = (m[d] || 0) + 1; });
  return Object.entries(m).sort().slice(-14).map(([date, count]) => ({ date: date.slice(5), count }));
};

function Overview() {
  const [d, setD] = useState(null);
  useEffect(() => { (async () => {
    const [stats, lost, found, emerg] = await Promise.all([
      supabase.rpc('platform_stats'),
      supabase.from('lost_reports').select('created_at,status,species'),
      supabase.from('found_reports').select('created_at,status,species'),
      supabase.from('emergency_reports').select('created_at,status'),
    ]);
    setD({ stats: stats.data, lost: lost.data || [], found: found.data || [], emerg: emerg.data || [] });
  })(); }, []);
  if (!d) return <Spinner />;
  const species = {};
  [...d.lost, ...d.found].forEach((r) => { species[r.species] = (species[r.species] || 0) + 1; });
  const pie = Object.entries(species).map(([name, value]) => ({ name, value }));
  const cards = [['Lost reports', d.lost.length], ['Found reports', d.found.length], ['Reunited', d.stats?.reunited], ['Users', d.stats?.users], ['Pets registered', d.stats?.pets_registered], ['Open emergencies', d.emerg.filter((e) => e.status === 'open').length]];
  return <div className="space-y-6">
    <div className="grid grid-cols-2 gap-4 md:grid-cols-6">{cards.map(([l, v]) => <div key={l} className="card text-center !p-4"><p className="text-3xl font-extrabold text-nova">{v ?? 0}</p><p className="text-xs font-bold text-cocoa-soft">{l}</p></div>)}</div>
    <div className="grid gap-6 md:grid-cols-2">
      <div className="card"><h2 className="mb-3 font-extrabold">Lost reports, last 14 active days</h2><ResponsiveContainer width="100%" height={240}><BarChart data={byDay(d.lost, 'created_at')}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="date" /><YAxis allowDecimals={false} /><Tooltip /><Bar dataKey="count" fill="#F97316" radius={[8, 8, 0, 0]} /></BarChart></ResponsiveContainer></div>
      <div className="card"><h2 className="mb-3 font-extrabold">Found reports, last 14 active days</h2><ResponsiveContainer width="100%" height={240}><BarChart data={byDay(d.found, 'created_at')}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="date" /><YAxis allowDecimals={false} /><Tooltip /><Bar dataKey="count" fill="#16A34A" radius={[8, 8, 0, 0]} /></BarChart></ResponsiveContainer></div>
      <div className="card"><h2 className="mb-3 font-extrabold">Reports by animal</h2>{pie.length === 0 ? <p className="text-cocoa-soft">No data yet.</p> : <ResponsiveContainer width="100%" height={240}><PieChart><Pie data={pie} dataKey="value" nameKey="name" label>{pie.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}</Pie><Tooltip /></PieChart></ResponsiveContainer>}</div>
    </div>
  </div>;
}

function Reports() {
  const [kind, setKind] = useState('lost');
  const table = kind === 'lost' ? 'lost_reports' : 'found_reports';
  const [rows, reload] = useQuery(() => supabase.from(table).select('*').order('created_at', { ascending: false }).limit(200));
  useEffect(() => { reload(); }, [table]); // eslint-disable-line
  const set = async (id, status) => { await supabase.from(table).update({ status }).eq('id', id); reload(); };
  return <div>
    <div className="mb-4 flex gap-2">{['lost', 'found'].map((k) => <button key={k} onClick={() => setKind(k)} className={`rounded-full px-4 py-2 text-sm font-bold ${kind === k ? 'bg-cocoa text-white' : 'bg-white'}`}>{k}</button>)}</div>
    {!rows ? <Spinner /> : rows.length === 0 ? <Empty>No reports.</Empty> : <div className="card overflow-x-auto !p-2"><table className="w-full text-left text-sm"><thead><tr className="text-cocoa-soft"><th className="p-3">Report</th><th>Animal</th><th>Location</th><th>Date</th><th>Status</th><th>Actions</th></tr></thead><tbody>{rows.map((r) => (
      <tr key={r.id} className="border-t border-cocoa/10"><td className="p-3"><Link className="font-bold text-nova" to={`/pets/${kind}/${r.id}`}>{r.report_code}</Link>{r.is_demo && ' (demo)'}</td><td>{r.species} {r.breed}</td><td>{r.locality}, {r.city}</td><td>{fmtDay(r.created_at)}</td><td>{r.status}</td>
        <td className="space-x-2 whitespace-nowrap"><button className="font-bold text-green-700" onClick={() => set(r.id, 'approved')}>Approve</button><button className="font-bold text-red-600" onClick={() => set(r.id, 'rejected')}>Reject</button><button className="font-bold text-amber-700" onClick={() => set(r.id, 'reunited')}>Reunited</button><button className="font-bold text-cocoa-soft" onClick={async () => { if (confirm('Delete permanently?')) { await supabase.from(table).delete().eq('id', r.id); reload(); } }}>Delete</button></td></tr>))}</tbody></table></div>}
  </div>;
}

function Users() {
  const [rows, reload] = useQuery(() => supabase.from('profiles').select('*').order('created_at', { ascending: false }));
  const role = async (id, r) => { await supabase.from('profiles').update({ role: r }).eq('id', id); reload(); };
  return !rows ? <Spinner /> : <div className="card overflow-x-auto !p-2"><table className="w-full text-left text-sm"><thead><tr className="text-cocoa-soft"><th className="p-3">Name</th><th>City</th><th>Role</th><th>Joined</th><th /></tr></thead><tbody>{rows.map((u) => <tr key={u.id} className="border-t border-cocoa/10"><td className="p-3">{u.full_name || '(no name)'}</td><td>{u.city}</td><td>{u.role}</td><td>{fmtDay(u.created_at)}</td><td><button className="font-bold text-nova" onClick={() => role(u.id, u.role === 'admin' ? 'user' : 'admin')}>{u.role === 'admin' ? 'Remove admin' : 'Make admin'}</button></td></tr>)}</tbody></table></div>;
}

function Orgs() {
  const [rows, reload] = useQuery(() => supabase.from('rescue_orgs').select('*').order('created_at', { ascending: false }));
  const set = async (id, status) => { await supabase.from('rescue_orgs').update({ status }).eq('id', id); reload(); };
  return !rows ? <Spinner /> : rows.length === 0 ? <Empty>No organisations registered.</Empty> : <div className="grid gap-4 md:grid-cols-2">{rows.map((o) => (
    <div key={o.id} className="card space-y-1 !p-5"><span className={`badge ${o.status === 'verified' ? 'bg-green-100 text-green-700' : o.status === 'pending' ? 'bg-amber-100 text-amber-700' : 'bg-red-100 text-red-700'}`}>{o.status}</span><p className="text-lg font-extrabold">{o.name}</p><p className="text-sm text-cocoa-soft">{o.org_type} · {o.city} · {o.phone}</p><p className="text-sm">{o.services}</p>
      <div className="space-x-3 pt-2 text-sm font-bold"><button className="text-green-700" onClick={() => set(o.id, 'verified')}>Verify</button><button className="text-red-600" onClick={() => set(o.id, 'rejected')}>Reject</button></div></div>))}</div>;
}

function Emergencies() {
  const [rows, reload] = useQuery(() => supabase.from('emergency_reports').select('*').order('created_at', { ascending: false }));
  const set = async (id, status) => { await supabase.from('emergency_reports').update({ status }).eq('id', id); reload(); };
  return !rows ? <Spinner /> : rows.length === 0 ? <Empty>No emergency reports.</Empty> : <div className="space-y-3">{rows.map((e) => (
    <div key={e.id} className="card flex gap-4 !p-4">{e.photo && <img src={e.photo} alt="" className="h-24 w-24 rounded-2xl object-cover" />}<div className="flex-1"><p className="font-extrabold">{e.kind} · {e.species} <span className="badge bg-sand">{e.status}</span></p><p className="text-sm">{e.description}</p><p className="text-xs text-cocoa-soft">{fmtDate(e.created_at)} · {e.contact_name} · {e.contact_phone}</p>
      <div className="space-x-3 pt-1 text-sm font-bold">{['assigned', 'resolved'].map((s) => <button key={s} className="text-nova" onClick={() => set(e.id, s)}>Mark {s}</button>)}{e.lat != null && <a className="text-nova" target="_blank" rel="noreferrer" href={`https://www.openstreetmap.org/?mlat=${e.lat}&mlon=${e.lng}#map=16/${e.lat}/${e.lng}`}>Map</a>}</div></div></div>))}</div>;
}

function Stories() {
  const [rows, reload] = useQuery(() => supabase.from('reunion_stories').select('*').order('created_at', { ascending: false }));
  const [busyId, setBusyId] = useState(null);
  const [results, setResults] = useState({});
  const set = async (id, status) => { await supabase.from('reunion_stories').update({ status }).eq('id', id); reload(); };

  async function approveAndPost(s) {
    if (!confirm(`Approve ${s.pet_name || 'this'} reunion story and publish it to @petnovasprp?`)) return;
    setBusyId(s.id);
    setResults((r) => ({ ...r, [s.id]: null }));
    try {
      const out = await adminApproveAndPostStory(s.id);
      setResults((r) => ({ ...r, [s.id]: out }));
      reload();
    } catch (e) {
      setResults((r) => ({ ...r, [s.id]: { ok: false, error: e?.message || 'Could not publish.' } }));
    } finally {
      setBusyId(null);
    }
  }

  return !rows ? <Spinner /> : rows.length === 0 ? <Empty>No stories submitted.</Empty> : <div className="space-y-3">{rows.map((s) => {
    const out = results[s.id];
    const postId = out?.post?.platform_post_id || s.instagram_post_id;
    const postUrl = out?.post?.published_url || s.instagram_published_url;
    return (
      <div key={s.id} className="card space-y-2 !p-4">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-extrabold">{s.pet_name} <span className="badge bg-sand">{s.status}</span></p>
          {s.allow_social_promotion && <span className="badge bg-emerald-100 text-emerald-700">Instagram sharing consented</span>}
          {s.feedback_rating ? <span className="badge bg-amber-100 text-amber-700">{s.feedback_rating}/5 feedback</span> : null}
        </div>
        <p className="text-sm">{s.story}</p>
        {s.photo && <img src={s.photo} alt={s.pet_name || 'Reunited pet'} className="h-24 w-24 rounded-xl object-cover" />}
        <div className="flex flex-wrap gap-3 pt-1 text-sm font-bold">
          <button className="text-green-700" onClick={() => set(s.id, 'approved')}>Approve</button>
          <button className="text-red-600" onClick={() => set(s.id, 'rejected')}>Reject</button>
          {s.allow_social_promotion !== false && (
            <button className="text-emerald-700" disabled={busyId === s.id} onClick={() => approveAndPost(s)}>
              {busyId === s.id ? 'Preparing & posting…' : 'Approve & Post to @petnovasprp'}
            </button>
          )}
          {postId && <a className="text-nova" target="_blank" rel="noreferrer" href={postUrl || 'https://www.instagram.com/petnovasprp'}>View Instagram post ({postId})</a>}
        </div>
        {out && <p className={`rounded-xl p-2 text-xs ${out.ok ? 'bg-green-100 text-green-800' : 'bg-amber-50 text-amber-900'}`}>{out.ok ? 'Published via the official Meta Instagram Graph API.' : (out.error || 'Queued for approval or manual posting.')}</p>}
      </div>
    );
  })}</div>;
}

/** Calibrate the similarity cut-offs without redeploying. Raise them if matches are noisy, lower them if real matches are missed. */
function Thresholds() {
  const [t, setT] = useState(null);
  const [msg, setMsg] = useState('');
  useEffect(() => { supabase.from('ai_settings').select('*').single().then(({ data }) => setT(data)); }, []);
  if (!t) return null;
  const save = async () => {
    if (!(t.high > t.possible && t.possible > 0 && t.high <= 1)) return setMsg('High must be above Possible, and both between 0 and 1.');
    const { error } = await supabase.from('ai_settings').update({ high: Number(t.high), possible: Number(t.possible) }).eq('id', true);
    setMsg(error ? error.message : 'Thresholds saved. New reports use them immediately.');
  };
  return <div className="card space-y-3"><h2 className="font-extrabold">Match thresholds (cosine similarity)</h2>
    <p className="text-sm text-cocoa-soft">Starting values are untested guesses. Calibrate them with real lost and found photo pairs.</p>
    <div className="grid gap-3 md:grid-cols-3">
      <label><span className="label">High potential ≥</span><input type="number" step="0.01" min="0" max="1" className="input" value={t.high} onChange={(e) => setT({ ...t, high: e.target.value })} /></label>
      <label><span className="label">Possible ≥</span><input type="number" step="0.01" min="0" max="1" className="input" value={t.possible} onChange={(e) => setT({ ...t, possible: e.target.value })} /></label>
      <div className="flex items-end"><button className="btn-primary w-full" onClick={save}>Save</button></div>
    </div>{msg && <p className="text-sm">{msg}</p>}</div>;
}

function AiMatching() {
  const [rows] = useQuery(() => supabase.from('ai_matches').select('*, lost:lost_reports(report_code), found:found_reports(report_code)').order('created_at', { ascending: false }).limit(100));
  if (!rows) return <Spinner />;
  const counts = ['High Potential Match', 'Possible Match'].map((c) => ({ category: c.replace(' Match', ''), count: rows.filter((r) => r.category === c).length }));
  return <div className="space-y-6"><Thresholds /><div className="card"><h2 className="mb-3 font-extrabold">Matches generated</h2><ResponsiveContainer width="100%" height={200}><BarChart data={counts}><XAxis dataKey="category" /><YAxis allowDecimals={false} /><Tooltip /><Bar dataKey="count" fill="#E8A317" radius={[8, 8, 0, 0]} /></BarChart></ResponsiveContainer></div>
    <div className="card overflow-x-auto !p-2"><table className="w-full text-left text-sm"><thead><tr className="text-cocoa-soft"><th className="p-3">Lost</th><th>Found</th><th>Similarity</th><th>Category</th><th>When</th></tr></thead><tbody>{rows.map((m) => <tr key={m.id} className="border-t border-cocoa/10"><td className="p-3">{m.lost?.report_code}</td><td>{m.found?.report_code}</td><td>{Math.round(m.similarity * 100)}%</td><td>{m.category}</td><td>{fmtDate(m.created_at)}</td></tr>)}</tbody></table></div></div>;
}

function ModerationAndAudits() {
  const [abuse, reloadAbuse] = useQuery(() => supabase.from('post_abuse_reports').select('*').order('created_at', { ascending: false }).limit(50));
  const [recoveries] = useQuery(() => supabase.from('recovery_records').select('*').order('reunited_at', { ascending: false }).limit(50));
  const [audits] = useQuery(() => supabase.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(50));

  const updateAbuse = async (id, status, postId = null) => {
    await supabase.from('post_abuse_reports').update({ status }).eq('id', id);
    if (status === 'reviewed' && postId) {
      await supabase.from('missing_pet_posts').update({ status: 'flagged' }).eq('id', postId);
    }
    reloadAbuse();
  };

  return (
    <div className="space-y-6">
      <div className="card space-y-3">
        <h2 className="text-xl font-extrabold">Community Feed Abuse Reports</h2>
        {!abuse ? <Spinner /> : abuse.length === 0 ? <p className="text-sm text-cocoa-soft">No abuse reports queued.</p> : (
          <div className="space-y-2">
            {abuse.map((a) => (
              <div key={a.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-cream p-3 text-sm">
                <div>
                  <span className="badge bg-sand">{a.status}</span>{' '}
                  <b>{a.reason}</b> · <span className="text-xs text-cocoa-soft">{fmtDate(a.created_at)}</span>
                </div>
                <div className="flex gap-2 text-xs font-bold">
                  <button className="text-red-600" onClick={() => updateAbuse(a.id, 'reviewed', a.post_id)}>Flag Post</button>
                  <button className="text-cocoa-soft" onClick={() => updateAbuse(a.id, 'dismissed')}>Dismiss</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card space-y-3">
        <h2 className="text-xl font-extrabold">Confirmed Recoveries ({recoveries?.length || 0})</h2>
        {!recoveries ? <Spinner /> : recoveries.length === 0 ? <p className="text-sm text-cocoa-soft">No recovery records yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead><tr className="text-cocoa-soft"><th className="p-2">Method</th><th>Notes</th><th>Reunited At</th></tr></thead>
              <tbody>{recoveries.map((r) => <tr key={r.id} className="border-t border-cocoa/10"><td className="p-2 font-bold">{r.recovery_method}</td><td>{r.notes}</td><td>{fmtDate(r.reunited_at)}</td></tr>)}</tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card space-y-3">
        <h2 className="text-xl font-extrabold">Security Audit Logs</h2>
        {!audits ? <Spinner /> : audits.length === 0 ? <p className="text-sm text-cocoa-soft">No audit logs recorded yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead><tr className="text-cocoa-soft"><th className="p-2">Time</th><th>Action</th><th>Resource</th></tr></thead>
              <tbody>{audits.map((l) => <tr key={l.id} className="border-t border-cocoa/10"><td className="p-2">{fmtDate(l.created_at)}</td><td className="font-bold">{l.action}</td><td>{l.resource_type}</td></tr>)}</tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
