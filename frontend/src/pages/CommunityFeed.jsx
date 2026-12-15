import { useEffect, useState, useCallback } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Heart,
  MessageCircle,
  Share2,
  Bookmark,
  Flag,
  MapPin,
  QrCode,
  Search,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  CheckCircle2,
  Sparkles,
  X,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useToast } from '../components/Toast';
import { Empty, Spinner } from '../components/Common';
import { fetchCommunityFeed, isMigrationRequiredError, MIGRATION_HINT } from '../lib/petnovaApi';
import { SPECIES, copyText, fmtDate, getPosition, placeholderImg, whatsappLink } from '../lib/util';

export default function CommunityFeed({ embedded = false }) {
  const { user, profile } = useAuth();
  const toast = useToast();
  const [sp] = useSearchParams();
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState(0);
  const [origin, setOrigin] = useState(null);
  const [migrationWarning, setMigrationWarning] = useState('');
  const [filters, setFilters] = useState({
    search: '',
    species: 'All',
    location: '',
    status: 'all',
    sort: 'latest',
  });
  const [selectedPost, setSelectedPost] = useState(null);

  const loadPosts = useCallback(
    async (pageNum = 1, append = false) => {
      if (append) setLoadingMore(true);
      else setLoading(true);
      setMigrationWarning('');
      try {
        const res = await fetchCommunityFeed({
          page: pageNum,
          limit: 8,
          search: filters.search,
          species: filters.species,
          location: filters.location,
          status: filters.status,
          sort: filters.sort,
          origin,
          userId: user?.id || null,
        });
        setPosts((prev) => (append ? [...prev, ...res.posts] : res.posts));
        setPage(pageNum);
        setHasMore(res.has_more);
        setTotal(res.total);
        if (res.fallback_core) {
          setMigrationWarning(
            'Showing live Missing Pet reports from the core database. Run backend/supabase/migrations/002_migrate_petnova_features.sql in your own Supabase SQL Editor to enable likes, comments, saves, and rich feed posts.'
          );
        }
      } catch (err) {
        if (isMigrationRequiredError(err)) {
          setMigrationWarning(MIGRATION_HINT);
        }
        if (!append) setPosts([]);
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [filters, origin, user?.id]
  );

  useEffect(() => {
    loadPosts(1, false);
  }, [loadPosts]);

  useEffect(() => {
    const pid = sp.get('post');
    if (pid) {
      supabase
        .from('missing_pet_posts')
        .select('*')
        .eq('id', pid)
        .maybeSingle()
        .then(({ data }) => {
          if (data) setSelectedPost({ ...data, photos: data.photo_urls || [], qr_identify_path: data.qr_code ? `/pet/identify/${data.qr_code}` : null });
        });
    }
  }, [sp]);

  async function enableNearby() {
    try {
      const pos = await getPosition();
      setOrigin(pos);
      setFilters((f) => ({ ...f, sort: 'nearby' }));
    } catch {
      toast('Location permission denied. Filter by city or area instead.', { type: 'error' });
    }
  }

  return (
    <div className={embedded ? 'space-y-6' : 'mx-auto max-w-4xl space-y-6 px-4 py-10'}>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <span className="badge bg-nova/15 text-nova-dark">Community Recovery Stream</span>
          <h1 className="mt-2 text-3xl font-extrabold md:text-4xl">Community Missing-Pet Feed</h1>
          <p className="mt-1 text-sm text-cocoa-soft">
            Help neighbours spot, share, and reunite missing pets. Only owner-confirmed posts appear here.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/scan" className="btn-ghost !px-4 !py-2 text-sm">
            <QrCode className="h-4 w-4" /> Scan QR / Search ID
          </Link>
          <Link to="/found-pet" className="btn-primary !px-4 !py-2 text-sm">
            Report Found Pet
          </Link>
        </div>
      </div>

      {migrationWarning && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <b>Database Migration Needed:</b> {migrationWarning}
        </div>
      )}

      {/* Search & Filter Bar */}
      <div className="card grid gap-3 md:grid-cols-5">
        <div className="relative md:col-span-2">
          <Search className="pointer-events-none absolute left-3.5 top-3.5 h-4 w-4 text-cocoa-soft" />
          <input
            className="input pl-10"
            placeholder="Search pet name, breed, Pet ID…"
            value={filters.search}
            onChange={(e) => setFilters({ ...filters, search: e.target.value })}
          />
        </div>
        <input
          className="input"
          placeholder="City or area"
          value={filters.location}
          onChange={(e) => setFilters({ ...filters, location: e.target.value })}
        />
        <select
          className="input"
          value={filters.species}
          onChange={(e) => setFilters({ ...filters, species: e.target.value })}
        >
          <option value="All">All pet types</option>
          {SPECIES.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
        <div className="flex gap-2">
          <select
            className="input"
            value={filters.status}
            onChange={(e) => setFilters({ ...filters, status: e.target.value })}
          >
            <option value="all">All statuses</option>
            <option value="missing">Missing only</option>
            <option value="reunited">Reunited</option>
          </select>
          <button
            type="button"
            onClick={enableNearby}
            title="Sort by nearby"
            className={`btn-ghost !px-3 ${filters.sort === 'nearby' ? '!border-nova !text-nova' : ''}`}
          >
            <Crosshair className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="flex items-center justify-between text-xs font-bold text-cocoa-soft">
        <span>Showing {posts.length} of {total} community posts</span>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setFilters({ ...filters, sort: 'latest' })}
            className={`rounded-full px-3 py-1 ${filters.sort === 'latest' ? 'bg-nova text-white' : 'bg-white'}`}
          >
            Latest
          </button>
          <button
            type="button"
            onClick={enableNearby}
            className={`rounded-full px-3 py-1 ${filters.sort === 'nearby' ? 'bg-nova text-white' : 'bg-white'}`}
          >
            Nearby
          </button>
        </div>
      </div>

      {loading ? (
        <Spinner />
      ) : posts.length === 0 ? (
        <Empty>
          No community posts match your filters yet. Owners can publish missing-pet announcements from their Dashboard, or browse <Link to="/pets" className="font-bold text-nova">Find a Pet</Link>.
        </Empty>
      ) : (
        <div className="pn-feed-grid">
          {posts.map((post) => (
            <InstaPostCard
              key={post.id}
              post={post}
              user={user}
              profile={profile}
              toast={toast}
              onOpenDetail={(p) => setSelectedPost(p)}
              onUpdate={(patch) => setPosts((prev) => prev.map((x) => (x.id === post.id ? { ...x, ...patch } : x)))}
            />
          ))}
        </div>
      )}

      {hasMore && (
        <div className="text-center">
          <button type="button" disabled={loadingMore} onClick={() => loadPosts(page + 1, true)} className="btn-ghost">
            {loadingMore ? 'Loading more…' : 'Load more posts'}
          </button>
        </div>
      )}

      {selectedPost && <PostDetailModal post={selectedPost} onClose={() => setSelectedPost(null)} />}
    </div>
  );
}

function InstaPostCard({ post, user, profile, toast, onOpenDetail, onUpdate }) {
  const [idx, setIdx] = useState(0);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [comments, setComments] = useState([]);
  const [commentText, setCommentText] = useState('');
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('Misleading or spam');

  const photos = post.photos?.length ? post.photos : [placeholderImg];
  const reunited = post.status === 'reunited';

  async function handleLike() {
    if (post._fallback_core) return toast('Likes require Migration 002 on your Supabase project.', { type: 'error' });
    if (!user) return toast('Sign in to like posts.', { type: 'error' });
    if (post.liked_by_me) {
      const { error } = await supabase.from('post_likes').delete().match({ post_id: post.id, user_id: user.id });
      if (!error) onUpdate({ liked_by_me: false, likes_count: Math.max(0, (post.likes_count || 1) - 1) });
    } else {
      const { error } = await supabase.from('post_likes').insert({ post_id: post.id, user_id: user.id });
      if (!error) onUpdate({ liked_by_me: true, likes_count: (post.likes_count || 0) + 1 });
      else toast(error.message, { type: 'error' });
    }
  }

  async function handleSave() {
    if (post._fallback_core) return toast('Saving feed posts requires Migration 002 on your Supabase project.', { type: 'error' });
    if (!user) return toast('Sign in to save posts.', { type: 'error' });
    if (post.saved_by_me) {
      await supabase.from('saved_posts').delete().match({ post_id: post.id, user_id: user.id });
      onUpdate({ saved_by_me: false });
      toast('Removed from saved posts.');
    } else {
      const { error } = await supabase.from('saved_posts').insert({ post_id: post.id, user_id: user.id });
      if (!error) {
        onUpdate({ saved_by_me: true });
        toast('Post saved.', { type: 'success' });
      }
    }
  }

  async function toggleComments() {
    if (post._fallback_core) return toast('Comments require Migration 002 on your Supabase project.', { type: 'error' });
    const next = !commentsOpen;
    setCommentsOpen(next);
    if (next && comments.length === 0) {
      const { data } = await supabase
        .from('post_comments')
        .select('*')
        .eq('post_id', post.id)
        .order('created_at', { ascending: true })
        .limit(100);
      setComments(data || []);
    }
  }

  async function submitComment(e) {
    e.preventDefault();
    if (!user) return toast('Sign in to comment.', { type: 'error' });
    if (!commentText.trim()) return;
    const author = (profile?.full_name || 'Community Member').trim().split(/\s+/)[0];
    const { data, error } = await supabase
      .from('post_comments')
      .insert({ post_id: post.id, user_id: user.id, author_name: author, body: commentText.trim() })
      .select()
      .single();
    if (error) return toast(error.message, { type: 'error' });
    setComments((prev) => [...prev, data]);
    setCommentText('');
    onUpdate({ comments_count: (post.comments_count || 0) + 1 });
  }

  async function handleShare() {
    const url = post._fallback_core && post.lost_report_id
      ? `${window.location.origin}/pets/lost/${post.lost_report_id}`
      : `${window.location.origin}/feed?post=${post.id}`;
    const copied = await copyText(url);
    if (!post._fallback_core) {
      await supabase.from('post_shares').insert({ post_id: post.id, user_id: user?.id || null, channel: 'clipboard' });
      onUpdate({ shares_count: (post.shares_count || 0) + 1 });
    }
    toast(copied ? 'Post link copied!' : url, { type: 'success' });
  }

  async function submitReport(e) {
    e.preventDefault();
    if (!user) return toast('Sign in to report inappropriate content.', { type: 'error' });
    const { error } = await supabase.from('post_abuse_reports').insert({
      post_id: post.id,
      reporter_id: user.id,
      reason: reportReason,
    });
    if (error) return toast(error.message, { type: 'error' });
    setReportOpen(false);
    toast('Thank you. Our moderators will review this post.', { type: 'success' });
  }

  return (
    <article className="pn-insta-card">
      <div className="flex items-center justify-between px-5 py-4">
        <div className="flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-full bg-nova/15 font-extrabold text-nova-dark">
            {(post.pet_name || post.species || 'P')[0]}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-extrabold">{post.pet_name || post.species}</span>
              {post.license_no && (
                <span className="rounded-full bg-sand px-2.5 py-0.5 font-mono text-xs font-bold text-cocoa">
                  {post.license_no}
                </span>
              )}
              <span className={`badge ${reunited ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-700'}`}>
                {reunited ? 'REUNITED' : 'MISSING'}
              </span>
            </div>
            <p className="flex items-center gap-1 text-xs text-cocoa-soft">
              <MapPin className="h-3.5 w-3.5 text-nova" />
              {[post.missing_location, post.city].filter(Boolean).join(', ')}
              {post.distance_km != null && ` · ${post.distance_km.toFixed(1)} km away`}
              {' · '}
              {fmtDate(post.published_at)}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setReportOpen(!reportOpen)}
          title="Report inappropriate content"
          className="rounded-full p-2 text-cocoa-soft hover:bg-sand hover:text-red-600"
        >
          <Flag className="h-4 w-4" />
        </button>
      </div>

      {/* Photo Carousel */}
      <div className="pn-carousel-frame">
        <img
          src={photos[idx]}
          alt={post.pet_name || post.species}
          className="h-full w-full cursor-pointer object-cover"
          onClick={() => onOpenDetail(post)}
        />
        {photos.length > 1 && (
          <>
            <button
              type="button"
              aria-label="Previous photo"
              onClick={() => setIdx((idx - 1 + photos.length) % photos.length)}
              className="pn-carousel-btn left-3"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <button
              type="button"
              aria-label="Next photo"
              onClick={() => setIdx((idx + 1) % photos.length)}
              className="pn-carousel-btn right-3"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
            <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 gap-1.5 rounded-full bg-cocoa/50 px-2.5 py-1">
              {photos.map((_, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setIdx(i)}
                  className={`h-2 w-2 rounded-full ${i === idx ? 'bg-white' : 'bg-white/40'}`}
                />
              ))}
            </div>
          </>
        )}
      </div>

      {/* Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-cocoa/10 px-5 py-3">
        <div className="flex items-center gap-4">
          <button type="button" onClick={handleLike} className="flex items-center gap-1.5 text-sm font-bold hover:text-nova">
            <Heart className={`h-5 w-5 ${post.liked_by_me ? 'fill-red-500 text-red-500' : ''}`} />
            <span>{post.likes_count || 0}</span>
          </button>
          <button type="button" onClick={toggleComments} className="flex items-center gap-1.5 text-sm font-bold hover:text-nova">
            <MessageCircle className="h-5 w-5" />
            <span>{post.comments_count || 0}</span>
          </button>
          <button type="button" onClick={handleShare} className="flex items-center gap-1.5 text-sm font-bold hover:text-nova">
            <Share2 className="h-5 w-5" />
            <span>{post.shares_count || 0}</span>
          </button>
          <a
            href={whatsappLink(`${post.title}\n${post.missing_location || post.city}\n${window.location.origin}/feed?post=${post.id}`)}
            target="_blank"
            rel="noreferrer"
            className="text-xs font-bold text-green-700 hover:underline"
          >
            WhatsApp
          </a>
        </div>
        <button type="button" onClick={handleSave} aria-label="Save post" className="hover:text-nova">
          <Bookmark className={`h-5 w-5 ${post.saved_by_me ? 'fill-nova text-nova' : ''}`} />
        </button>
      </div>

      {/* Content */}
      <div className="space-y-3 px-5 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xl font-extrabold">
            {post.pet_name || post.species}{' '}
            <span className="text-sm font-normal text-cocoa-soft">
              · {[post.species, post.breed].filter(Boolean).join(' · ')}
            </span>
          </h2>
          {!reunited ? (
            <Link
              to={`/found-pet?pet_code=${encodeURIComponent(post.license_no || '')}&species=${encodeURIComponent(post.species)}`}
              className="btn-primary !px-4 !py-2 text-xs"
            >
              Found This Pet
            </Link>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-3 py-1 text-xs font-extrabold text-green-800">
              <CheckCircle2 className="h-4 w-4" /> Safely Reunited
            </span>
          )}
        </div>

        <p className="whitespace-pre-line text-sm leading-relaxed text-cocoa">{post.caption}</p>
        {post.hashtags && <p className="text-xs font-bold text-nova-dark">{post.hashtags}</p>}
        {post.ai_summary && (
          <p className="flex items-start gap-1.5 rounded-2xl bg-sand/70 p-2.5 text-xs text-cocoa-soft">
            <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-nova" />
            <span><b>Visual Traits:</b> {post.ai_summary}</span>
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs font-bold">
          <div className="flex flex-wrap gap-3">
            {post.qr_identify_path && (
              <Link to={post.qr_identify_path} className="inline-flex items-center gap-1 text-nova hover:underline">
                <QrCode className="h-3.5 w-3.5" /> Open QR ID Card
              </Link>
            )}
            <button type="button" onClick={() => onOpenDetail(post)} className="text-cocoa-soft hover:text-nova">
              View full details
            </button>
          </div>
          {post.lost_report_id && (
            <Link to={`/pets/lost/${post.lost_report_id}`} className="text-cocoa-soft hover:text-nova">
              Map &amp; Sightings →
            </Link>
          )}
        </div>

        {reportOpen && (
          <form onSubmit={submitReport} className="space-y-2 rounded-2xl border border-red-200 bg-red-50 p-3">
            <p className="text-xs font-bold text-red-800">Report inappropriate content</p>
            <select className="input !py-2 text-xs" value={reportReason} onChange={(e) => setReportReason(e.target.value)}>
              <option>Misleading or spam</option>
              <option>Harassment or private info exposure</option>
              <option>Inappropriate imagery</option>
              <option>Scam / extortion attempt</option>
            </select>
            <div className="flex gap-2">
              <button className="btn !bg-red-600 !px-3 !py-1.5 text-xs text-white">Submit report</button>
              <button type="button" className="btn-ghost !px-3 !py-1.5 text-xs" onClick={() => setReportOpen(false)}>Cancel</button>
            </div>
          </form>
        )}

        {commentsOpen && (
          <div className="space-y-3 border-t border-cocoa/10 pt-3">
            <div className="max-h-52 space-y-2 overflow-y-auto">
              {comments.length === 0 ? (
                <p className="text-xs text-cocoa-soft">No comments yet. Share a sighting tip or words of support.</p>
              ) : (
                comments.map((c) => (
                  <div key={c.id} className="rounded-2xl bg-cream px-3 py-2 text-xs">
                    <span className="font-extrabold">{c.author_name}</span>{' '}
                    <span className="text-cocoa-soft">· {fmtDate(c.created_at)}</span>
                    <p className="mt-0.5 text-cocoa">{c.body}</p>
                  </div>
                ))
              )}
            </div>
            <form onSubmit={submitComment} className="flex gap-2">
              <input
                className="input !py-2 text-xs"
                placeholder={user ? 'Add a comment or sighting clue…' : 'Sign in to comment'}
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
              />
              <button className="btn-primary !px-4 !py-2 text-xs">Post</button>
            </form>
          </div>
        )}
      </div>
    </article>
  );
}

function PostDetailModal({ post, onClose }) {
  const photos = post.photos?.length ? post.photos : [placeholderImg];
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-cocoa/60 p-4 backdrop-blur-sm">
      <div className="card relative max-h-[90vh] w-full max-w-2xl space-y-4 overflow-y-auto">
        <button type="button" onClick={onClose} aria-label="Close" className="absolute right-4 top-4 rounded-full bg-sand p-2 hover:bg-nova hover:text-white">
          <X className="h-4 w-4" />
        </button>
        <div className="flex items-center gap-2 pr-10">
          <span className={`badge ${post.status === 'reunited' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-700'}`}>
            {post.status === 'reunited' ? 'REUNITED' : 'MISSING'}
          </span>
          {post.license_no && <span className="badge bg-sand font-mono">{post.license_no}</span>}
        </div>
        <h2 className="text-2xl font-extrabold">{post.title}</h2>
        <div className="grid gap-2 sm:grid-cols-2">
          {photos.map((url) => <img key={url} src={url} alt="" className="h-48 w-full rounded-2xl object-cover" />)}
        </div>
        <p className="whitespace-pre-line text-sm">{post.caption}</p>
        <div className="grid gap-2 rounded-2xl bg-cream p-3 text-xs sm:grid-cols-2">
          <p><b>Pet:</b> {post.pet_name || post.species}</p>
          <p><b>Breed:</b> {post.breed || 'Unknown'}</p>
          <p><b>Location:</b> {[post.missing_location, post.city].filter(Boolean).join(', ')}</p>
          <p><b>Published:</b> {fmtDate(post.published_at)}</p>
        </div>
        <div className="flex flex-wrap gap-3">
          {post.status !== 'reunited' && (
            <Link to={`/found-pet?pet_code=${encodeURIComponent(post.license_no || '')}`} className="btn-primary text-sm">
              Found This Pet
            </Link>
          )}
          {post.qr_identify_path && (
            <Link to={post.qr_identify_path} className="btn-ghost text-sm">
              <QrCode className="h-4 w-4" /> Open QR Identification
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
