import { useState } from 'react';
import {
  AlertTriangle, CheckCircle2, Eye, Mail, MessageCircle, ShieldCheck, Sparkles, XCircle,
} from 'lucide-react';
import { useAuth } from '../../lib/auth';
import { Empty, Spinner } from '../Common';
import { markNotificationReadAction, sendMessageToUser, verifyMatchAction } from '../../lib/petnovaApi';
import { fmtDate, placeholderImg } from '../../lib/util';

const DELIVERY_STYLE = {
  pending: 'bg-sand text-cocoa-soft',
  sent: 'bg-blue-100 text-blue-800',
  read: 'bg-green-100 text-green-800',
  failed: 'bg-red-100 text-red-800',
};

export function OwnerAiFoundMatchesSection({ matches, reload }) {
  const { user } = useAuth();
  const [busyId, setBusyId] = useState(null);
  const [msgBox, setMsgBox] = useState({});
  const [openId, setOpenId] = useState(null);
  const [statusMsg, setStatusMsg] = useState('');

  if (!matches) return <Spinner />;

  async function act(match, action) {
    if (action === 'confirm_recovery' && !window.confirm('Mark this pet as reunited? This closes the match after your confirmation.')) return;
    setBusyId(match.id);
    setStatusMsg('');
    try {
      const note = action === 'request_info'
        ? window.prompt('What would you like to ask the finder?')
        : null;
      if (action === 'request_info' && note === null) { setBusyId(null); return; }
      await verifyMatchAction({ matchId: match.id, action, note });
      setStatusMsg({
        reject: 'Match rejected. The found report stays open for other owners.',
        request_info: 'Your interest and secure contact request were sent to the finder.',
        confirm_recovery: 'Reunion confirmed. The report has been marked reunited.',
      }[action] || 'Updated.');
      reload();
    } catch (e) {
      setStatusMsg(e?.message || 'Could not update this match.');
    } finally {
      setBusyId(null);
    }
  }

  async function message(match) {
    const body = (msgBox[match.id] || '').trim();
    if (!body) return;
    try {
      await sendMessageToUser({
        fromUser: user.id,
        toUser: match.found_pet_report?.finder_id,
        kind: 'found',
        reportId: match.found_pet_report_id || match.found_id,
        body: `[Re: ${match.pet?.name || 'your pet'}] ${body}`,
      });
      setMsgBox((p) => ({ ...p, [match.id]: '' }));
      setStatusMsg('Secure message sent to the finder. They never see your phone or email.');
      reload();
    } catch (e) {
      setStatusMsg(e?.message || 'Could not send the message.');
    }
  }

  async function markRead(match) {
    if (!match.notification) return;
    try {
      await markNotificationReadAction(match.notification.id);
      reload();
    } catch { /* best effort: the badge refresh will settle it */ }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-extrabold">AI Found Pet Matches</h1>
        <p className="mt-1 flex items-start gap-2 text-sm text-cocoa-soft">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          Found-pet reports whose visual score is above 50% against your registered pet photos. Similarity is a lead, not a confirmed identity — verify with the finder before reuniting.
        </p>
      </div>

      {statusMsg && <p className="rounded-2xl bg-sand p-3 text-sm">{statusMsg}</p>}

      {matches.length === 0 ? (
        <Empty>No AI found-pet camera matches yet. Matching owners are notified automatically when a finder submits a camera report.</Empty>
      ) : (
        <div className="space-y-4">
          {matches.map((m) => {
            const report = m.found_pet_report || {};
            const notif = m.notification;
            const isOpen = openId === m.id;
            return (
              <div key={m.id} className="card space-y-4">
                <div className="flex flex-wrap gap-4">
                  <img src={m.pet?.photo_url || placeholderImg} alt="" className="h-24 w-24 rounded-2xl object-cover" />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-xl font-extrabold">{m.pet?.name || 'Registered pet'}</h3>
                      <span className="badge bg-nova/15 text-nova-dark">{m.similarity_percent ?? Math.round((m.similarity || 0) * 100)}% similarity</span>
                      <span className="badge bg-sand text-cocoa">{m.category}</span>
                    </div>
                    <p className="text-sm text-cocoa-soft">{[m.pet?.species, m.pet?.breed].filter(Boolean).join(' · ')} · Reported {fmtDate(m.created_at)}</p>
                    <p className="mt-1 text-sm"><b>Found near:</b> {report.found_location || 'Not shared'}, {report.city || '—'} · <b>Date:</b> {fmtDate(report.found_at)}</p>
                    <p className="text-xs text-cocoa-soft">
                      Report status: <b>{report.status || 'submitted'}</b> · ID: <span className="font-mono">{report.report_code || '—'}</span>
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <span className="badge bg-green-100 text-green-800"><ShieldCheck className="mr-1 inline h-3 w-3" />Owner details private</span>
                      <span className={`badge ${DELIVERY_STYLE[notif?.delivery_status || (notif ? 'pending' : 'failed')] || 'bg-sand'}`}>
                        Notification: {notif?.delivery_status || (notif ? 'pending' : 'not sent')}{notif?.read ? ' · read' : ''}
                      </span>
                      {notif && !notif.read && <button onClick={() => markRead(m)} className="text-xs font-bold text-nova">Mark read</button>}
                    </div>
                  </div>
                </div>

                {isOpen && (
                  <div className="rounded-3xl bg-cream p-4 text-sm">
                    <p className="font-bold">Found-pet report details</p>
                    <p className="mt-1 text-cocoa-soft">{report.description || 'No description provided.'}</p>
                    <p className="mt-1 text-xs text-cocoa-soft">
                      Species: {report.species || 'Unknown'} · Breed guess: {report.breed_guess || 'not specified'} · Photo: {report.photo_urls?.length ? `${report.photo_urls.length} uploaded` : 'none'}
                    </p>
                    <p className="mt-2 text-xs text-amber-800">The finder&apos;s phone and email are never shown here. Use the secure message box below.</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <input className="input max-w-md flex-1" placeholder="Write a secure message to the finder…" value={msgBox[m.id] || ''} onChange={(e) => setMsgBox((p) => ({ ...p, [m.id]: e.target.value }))} />
                      <button onClick={() => message(m)} className="btn-primary !py-2 text-sm"><MessageCircle className="h-4 w-4" />Send securely</button>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  <button onClick={() => setOpenId(isOpen ? null : m.id)} className="btn-ghost !py-1.5 text-xs"><Eye className="h-4 w-4" />{isOpen ? 'Hide details' : 'View found report details'}</button>
                  <button disabled={!!busyId} onClick={() => act(m, 'request_info')} className="btn-ghost !py-1.5 text-xs"><Sparkles className="h-4 w-4" />Confirm it may be mine</button>
                  <button disabled={!!busyId} onClick={() => act(m, 'confirm_recovery')} className="btn !bg-green-600 !py-1.5 text-xs text-white"><CheckCircle2 className="h-4 w-4" />Mark as reunited</button>
                  <button disabled={!!busyId} onClick={() => act(m, 'reject')} className="btn-ghost !py-1.5 text-xs"><XCircle className="h-4 w-4" />Reject incorrect match</button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <p className="flex items-center gap-1 text-xs text-cocoa-soft"><Mail className="h-4 w-4" />Email and push notifications are delivered through the existing notification pipeline; delivery state is shown per match.</p>
    </div>
  );
}
