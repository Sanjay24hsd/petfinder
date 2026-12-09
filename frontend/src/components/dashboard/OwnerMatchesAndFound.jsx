import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, HelpCircle, MessageCircle, PartyPopper, Sparkles, XCircle } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../lib/auth';
import { Empty, Spinner } from '../Common';
import { verifyMatchAction } from '../../lib/petnovaApi';
import { fmtDate, placeholderImg } from '../../lib/util';

export function OwnerAiMatchesSection({ matches, reload }) {
  const { user } = useAuth();
  const [busyId, setBusyId] = useState(null);
  const [msgBox, setMsgBox] = useState({});
  const [statusMsg, setStatusMsg] = useState('');

  if (!matches) return <Spinner />;

  async function verify(matchId, action) {
    if (action === 'confirm_recovery') {
      if (!confirm('Confirm this found pet is yours and mark your pet, report, and community post as REUNITED?')) return;
    }
    setBusyId(matchId);
    setStatusMsg('');
    try {
      const note = action === 'request_info' ? prompt('What additional details or photo angle would you like from the finder?') : null;
      if (action === 'request_info' && note === null) {
        setBusyId(null);
        return;
      }
      await verifyMatchAction({ matchId, action, note });
      setStatusMsg(
        action === 'confirm_recovery'
          ? 'Recovery confirmed! Pet, missing report, and community post are now marked REUNITED.'
          : action === 'reject'
            ? 'Match marked as rejected.'
            : 'Information request sent to the finder.'
      );
      reload();
    } catch (e) {
      setStatusMsg(e.message);
    } finally {
      setBusyId(null);
    }
  }

  async function sendFinderMessage(m) {
    const body = (msgBox[m.id] || '').trim();
    const toUser = m.finder_id || m.found?.owner_id;
    if (!body || !toUser) return;
    const { error } = await supabase.from('messages').insert({
      from_user: user.id,
      to_user: toUser,
      kind: 'found',
      report_id: m.found_id || null,
      body: `[Re: ${m.pet?.name || m.lost?.pet_name || 'Pet'}] ${body}`,
    });
    if (error) return setStatusMsg(error.message);
    setMsgBox((prev) => ({ ...prev, [m.id]: '' }));
    setStatusMsg('Secure in-app message sent to the finder.');
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-extrabold">AI Match Results</h1>
        <p className="mt-1 text-sm text-cocoa-soft">
          Suggestions based on CLIP photo similarity and visual analysis. Always verify carefully before confirming recovery.{' '}
          <Link to="/match" className="font-bold text-nova">Run a manual photo match →</Link>
        </p>
      </div>

      {statusMsg && <p className="rounded-2xl bg-sand p-3 text-sm font-bold">{statusMsg}</p>}

      {matches.length === 0 ? (
        <Empty>No matches yet. You will be notified when a similar pet is reported.</Empty>
      ) : (
        <div className="space-y-4">
          {matches.map((m) => {
            const petName = m.pet?.name || m.lost?.pet_name || m.lost?.species || 'Your pet';
            const petPhoto = m.pet?.photo_url || m.lost?.photos?.[0] || placeholderImg;
            const foundPhoto = m.found_pet?.photo_urls?.[0] || m.found?.photos?.[0] || placeholderImg;
            const foundLoc = m.found_pet?.found_location || m.found?.locality || m.found?.city || 'Not specified';
            const finderUid = m.found_pet?.finder_id || m.found?.owner_id;
            const reviewStatus = m.review_status || 'pending_review';

            return (
              <div key={m.id} className="card space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`badge ${m.category === 'High Potential Match' ? 'bg-green-100 text-green-800' : 'bg-amber-100 text-amber-800'}`}>
                      {m.category}
                    </span>
                    <span className="badge bg-sand">{Math.round((m.similarity || 0) * 100)}% visual similarity</span>
                    {m.gemini_confidence != null && (
                      <span className="badge bg-nova/15 text-nova-dark">
                        <Sparkles className="mr-1 inline h-3 w-3" /> Gemini: {Math.round(m.gemini_confidence)}%
                      </span>
                    )}
                  </div>
                  <span className="badge bg-cream text-cocoa">{reviewStatus.replace(/_/g, ' ')}</span>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="rounded-2xl bg-cream p-3 text-center">
                    <p className="mb-2 text-xs font-extrabold text-cocoa-soft">Your Pet: {petName}</p>
                    <img src={petPhoto} alt="" className="mx-auto h-40 w-full rounded-xl object-cover" />
                  </div>
                  <div className="rounded-2xl bg-cream p-3 text-center">
                    <p className="mb-2 text-xs font-extrabold text-cocoa-soft">Found Pet Submission</p>
                    <img src={foundPhoto} alt="" className="mx-auto h-40 w-full rounded-xl object-cover" />
                  </div>
                </div>

                <p className="text-sm">
                  <b>Found location:</b> {foundLoc}{m.distance_km != null && ` · ${m.distance_km.toFixed(1)} km away`}
                </p>

                {m.gemini_analysis?.reasoning && (
                  <p className="rounded-2xl bg-sand/70 p-3 text-xs"><b>AI Visual Comparison:</b> {m.gemini_analysis.reasoning}</p>
                )}

                {reviewStatus !== 'confirmed' && reviewStatus !== 'rejected' && m.found_pet_report_id && (
                  <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={busyId === m.id} onClick={() => verify(m.id, 'confirm_recovery')} className="btn-primary !px-4 !py-2 text-xs">
                      <PartyPopper className="h-4 w-4" /> Confirm Match &amp; Mark Reunited
                    </button>
                    <button type="button" disabled={busyId === m.id} onClick={() => verify(m.id, 'request_info')} className="btn-ghost !px-4 !py-2 text-xs">
                      <HelpCircle className="h-4 w-4" /> Request More Info
                    </button>
                    <button type="button" disabled={busyId === m.id} onClick={() => verify(m.id, 'reject')} className="btn-ghost !border-red-200 !px-4 !py-2 text-xs !text-red-600">
                      <XCircle className="h-4 w-4" /> Reject Match
                    </button>
                  </div>
                )}

                {m.found_id && (
                  <Link to={`/pets/found/${m.found_id}`} className="inline-block text-xs font-bold text-nova hover:underline">
                    View Found Report Details →
                  </Link>
                )}

                {finderUid && (
                  <div className="flex flex-wrap gap-2 border-t border-cocoa/10 pt-3">
                    <input
                      className="input flex-1 !py-2 text-xs"
                      placeholder="Message the finder privately through PetNova…"
                      value={msgBox[m.id] || ''}
                      onChange={(e) => setMsgBox((prev) => ({ ...prev, [m.id]: e.target.value }))}
                    />
                    <button type="button" onClick={() => sendFinderMessage(m)} className="btn-ghost !px-4 !py-2 text-xs">
                      <MessageCircle className="h-3.5 w-3.5" /> Message Finder
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function OwnerFoundReportsSection({ reports }) {
  const { user } = useAuth();
  const [msgBox, setMsgBox] = useState({});
  const [info, setInfo] = useState('');

  if (!reports) return <Spinner />;

  async function msgFinder(r) {
    const body = (msgBox[r.id] || '').trim();
    if (!body || !r.finder_id) return;
    await supabase.from('messages').insert({
      from_user: user.id,
      to_user: r.finder_id,
      kind: 'found',
      report_id: r.found_report_id || null,
      body: `[Found Report ${r.report_code}] ${body}`,
    });
    setMsgBox((prev) => ({ ...prev, [r.id]: '' }));
    setInfo('Message delivered securely.');
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-extrabold">Found Pet Reports</h1>
        <p className="text-sm text-cocoa-soft">Reports submitted via QR tag scans, License ID search, or AI matching.</p>
      </div>
      {info && <p className="rounded-2xl bg-sand p-3 text-sm font-bold">{info}</p>}
      {reports.length === 0 ? (
        <Empty>No found-pet reports linked to your pets yet.</Empty>
      ) : (
        <div className="space-y-4">
          {reports.map((r) => (
            <div key={r.id} className="card space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="badge bg-nova/15 text-nova-dark">{r.report_code}</span>
                  <span className="badge bg-sand">{String(r.submission_method || '').replace(/_/g, ' ')}</span>
                  <span className="badge bg-green-100 text-green-800">{r.status}</span>
                </div>
                <span className="text-xs text-cocoa-soft">{fmtDate(r.found_at)}</span>
              </div>
              <div className="flex flex-wrap gap-3">
                {(r.photo_urls || []).map((u) => <img key={u} src={u} alt="" className="h-24 w-24 rounded-2xl object-cover" />)}
                <div className="flex-1 space-y-1 text-sm">
                  <p className="font-extrabold">{r.species} {r.breed_guess || ''}</p>
                  <p><b>Location:</b> {r.found_location}, {r.city}</p>
                  <p className="text-cocoa-soft">{r.description}</p>
                </div>
              </div>
              {r.finder_id && (
                <div className="flex gap-2">
                  <input className="input flex-1 !py-2 text-xs" placeholder="Reply to finder via private PetNova message…" value={msgBox[r.id] || ''} onChange={(e) => setMsgBox((prev) => ({ ...prev, [r.id]: e.target.value }))} />
                  <button type="button" onClick={() => msgFinder(r)} className="btn-primary !px-4 !py-2 text-xs">Send</button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
