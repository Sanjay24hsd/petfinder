import { useState } from 'react';
import { CheckCircle2, Copy, Download, ExternalLink, Loader2, Send, Sparkles } from 'lucide-react';
import { useAuth } from '../lib/auth';
import { oneClickPostToInstagram, oneClickPromoteSuccessStory } from '../lib/socialCampaignApi';
import { copyText } from '../lib/util';

const IG_LINK = 'https://www.instagram.com/petnovasprp';

/**
 * AI poster + caption + official @petnovasprp Instagram publish widget.
 * Works for verified lost-pet reports (lost_alert) and consented reunion stories (success_story).
 * Only reports a success when the Edge Function returns a real Meta Graph API post ID.
 */
export default function OneClickInstagram({ report = null, story = null, settings = null, onDone = null, compact = false }) {
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [res, setRes] = useState(null);
  const [err, setErr] = useState('');
  const [copied, setCopied] = useState(false);

  const isStory = Boolean(story?.id);
  const source = isStory ? story : report;
  const sourceId = source?.id;
  const consentAllowed = source?.allow_social_promotion !== false;

  if (!user || !sourceId || !consentAllowed) return null;

  async function runOneClick() {
    setBusy(true);
    setErr('');
    setProgress('Preparing AI poster & caption…');
    setCopied(false);
    setRes(null);
    try {
      const out = isStory
        ? await oneClickPromoteSuccessStory({ story, userId: user.id, settings, onProgress: setProgress })
        : await oneClickPostToInstagram({ report, userId: user.id, settings, onProgress: setProgress });
      setRes(out);
      onDone?.(out);
    } catch (e) {
      setErr(e?.message || 'Could not generate or post to @petnovasprp.');
    } finally {
      setBusy(false);
      setProgress('');
    }
  }

  const postId = res?.post?.platform_post_id;
  const postUrl = res?.post?.published_url || story?.instagram_published_url || null;
  const downloadName = isStory
    ? `petnova-reunited-${story.pet_name || 'story'}.png`
    : `petnova-rescue-${report.report_code || 'poster'}.png`;

  return (
    <div className={`space-y-3 rounded-3xl border border-nova/25 bg-cream ${compact ? 'p-3' : 'p-4'}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="flex items-center gap-1.5 text-sm font-extrabold text-cocoa">
            <Sparkles className="h-4 w-4 text-nova" />
            {isStory ? 'Share Reunion on @petnovasprp' : 'One-Click AI Post to @petnovasprp'}
          </p>
          <p className="text-xs text-cocoa-soft">
            AI generates a branded 1080×1080 {isStory ? 'celebration' : 'rescue'} poster &amp; caption from verified data, then publishes to the community Instagram account.
          </p>
        </div>
        <button type="button" onClick={runOneClick} disabled={busy} className="btn-primary !px-5 !py-2.5 text-xs">
          {busy ? (
            <><Loader2 className="h-4 w-4 animate-spin" /> {progress || 'Working…'}</>
          ) : (
            <><Send className="h-4 w-4" /> Post on Community Instagram Account (@petnovasprp)</>
          )}
        </button>
      </div>

      {busy && <p className="text-xs font-bold text-nova">{progress || 'Preparing AI poster & caption…'}</p>}
      {err && <p className="rounded-2xl bg-red-100 p-3 text-xs text-red-700">{err}</p>}

      {res && (
        <div className={`space-y-3 rounded-2xl p-3 text-xs ${res.ok ? 'bg-green-100 text-green-950' : 'bg-amber-50 text-amber-950'}`}>
          {res.ok ? (
            <p className="flex flex-wrap items-center gap-1.5 font-extrabold">
              <CheckCircle2 className="h-4 w-4 text-green-700" />
              Published on @petnovasprp by the official Meta Instagram Graph API.
              {postId && <span className="font-mono font-bold">Post ID: {postId}</span>}
            </p>
          ) : (
            <p className="font-bold leading-relaxed">{res.error || 'Automatic posting is not available right now.'}</p>
          )}

          <div className="flex flex-wrap items-start gap-3">
            {(res.posterUrl || res.campaign?.poster_url) && (
              <img
                src={res.posterUrl || res.campaign?.poster_url}
                alt={isStory ? 'Generated success-story poster' : 'Generated Instagram rescue poster'}
                className="h-28 w-28 rounded-xl object-cover shadow"
              />
            )}
            <div className="min-w-0 flex-1 space-y-2">
              <p className="line-clamp-5 whitespace-pre-line text-cocoa-soft">{res.caption}</p>
              <div className="flex flex-wrap gap-2">
                {res.ok && postUrl && (
                  <a href={postUrl} target="_blank" rel="noreferrer" className="btn-primary !px-3 !py-1.5 text-xs">
                    <ExternalLink className="h-3.5 w-3.5" /> View Instagram Post
                  </a>
                )}
                {!res.ok && (
                  <>
                    {(res.posterUrl || res.campaign?.poster_url) && (
                      <a href={res.posterUrl || res.campaign?.poster_url} download={downloadName} target="_blank" rel="noreferrer" className="btn-ghost !px-3 !py-1.5 text-xs">
                        <Download className="h-3.5 w-3.5" /> Download Poster
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={async () => { await copyText(res.caption || ''); setCopied(true); }}
                      className="btn-ghost !px-3 !py-1.5 text-xs"
                    >
                      <Copy className="h-3.5 w-3.5" /> {copied ? 'Copied!' : 'Copy Caption'}
                    </button>
                  </>
                )}
                <a href={IG_LINK} target="_blank" rel="noreferrer" className="btn-ghost !px-3 !py-1.5 text-xs">
                  <ExternalLink className="h-3.5 w-3.5" /> Open @petnovasprp
                </a>
              </div>
              {!res.ok && res.trackingUrl && <p className="break-all text-[11px] text-cocoa-soft">Tracking link: {res.trackingUrl}</p>}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
