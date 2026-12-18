import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { Spinner } from '../components/Common';

/** Public campaign tracking URL (/c/:slug?src=instagram). Increments clicks, then routes to a lost report or a reunion story. */
export default function CampaignRedirect() {
  const { slug } = useParams();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const src = sp.get('src') || sp.get('utm_source') || 'direct';
        const { data, error } = await supabase.rpc('track_campaign_click', { slug, src_platform: src });
        if (!active) return;
        const destination = data?.redirect_path
          || (data?.reunion_story_id ? `/stories#story-${data.reunion_story_id}` : data?.lost_report_id ? `/pets/lost/${data.lost_report_id}` : null);
        if (error || !destination) {
          setNotFound(true);
          return;
        }
        nav(destination, { replace: true });
      } catch {
        if (active) setNotFound(true);
      }
    })();
    return () => { active = false; };
  }, [slug, sp, nav]);

  if (!notFound) return <Spinner />;

  return (
    <div className="mx-auto max-w-md space-y-4 px-4 py-24 text-center">
      <h1 className="text-2xl font-extrabold">Campaign link not found</h1>
      <p className="text-sm text-cocoa-soft">This rescue campaign link may have expired or been removed.</p>
      <Link to="/pets" className="btn-primary">Browse Missing &amp; Found Pets</Link>
    </div>
  );
}
