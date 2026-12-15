// Supabase Edge Function: sends a web-push message to the user's phones/browsers whenever a row is inserted into `notifications`.
// Wire it up with a Database Webhook (INSERT on public.notifications -> this function, header x-webhook-secret).
// Secrets: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto:you@example.com), WEBHOOK_SECRET.
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

webpush.setVapidDetails(Deno.env.get('VAPID_SUBJECT')!, Deno.env.get('VAPID_PUBLIC_KEY')!, Deno.env.get('VAPID_PRIVATE_KEY')!);
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

async function markDelivery(id: string | undefined, status: string, error?: string) {
  if (!id) return;
  await db.from('notifications').update({
    delivery_status: status,
    delivered_at: status === 'sent' ? new Date().toISOString() : null,
    last_error: error ?? null,
  }).eq('id', id);
}

Deno.serve(async (req) => {
  if (req.headers.get('x-webhook-secret') !== Deno.env.get('WEBHOOK_SECRET')) return new Response('forbidden', { status: 403 });
  const { record } = await req.json();
  if (!record?.user_id) return new Response('ignored');

  const { data: subs } = await db.from('push_subscriptions').select('*').eq('user_id', record.user_id);
  const payload = JSON.stringify({ title: record.title, body: record.body ?? '', url: record.link ?? '/', tag: record.id });

  const results: { status: string; error?: string }[] = await Promise.all((subs ?? []).map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload);
      return { status: 'sent' };
    } catch (e: any) {
      // 404/410 means the phone unsubscribed or the browser data was cleared: remove the dead endpoint.
      if (e.statusCode === 404 || e.statusCode === 410) await db.from('push_subscriptions').delete().eq('id', s.id);
      return { status: 'failed', error: String(e?.message ?? e) };
    }
  }));
  const failed = results.find((r) => r.status === 'failed');
  const status = failed ? 'failed' : 'sent';
  await markDelivery(record.id, status, failed?.error);
  return new Response(JSON.stringify({
    sent: results.filter((r) => r.status === 'sent').length,
    failed: results.filter((r) => r.status === 'failed').length,
    delivery_status: status,
  }), { headers: { 'content-type': 'application/json' } });
});
