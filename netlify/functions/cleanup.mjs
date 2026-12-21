// Cigar Connection — nightly tidy of the shop's Blob store.
//
// Runs once a day at 03:00 UTC (10:00 in Phnom Penh) on Netlify's schedule.
// Three kinds of key are housekeeping and should not live forever:
//   rl:*     rate-limit counters, one per name per window (10 or 15 minutes old
//            is already stale, so any of them can go)
//   idem:*   the "same key, same order" notes the checkout leaves, kept a week
//   lock:*   the stock lock, kept until it goes stale (a minute)
//
// Orders are business records and are NOT touched here. How long an order is
// kept is a decision for the lounge, not a cron job.
import { getStore } from '@netlify/blobs';

export const config = {
  schedule: '0 3 * * *',
};

const DAY = 24 * 60 * 60 * 1000;

export default async () => {
  const store = getStore({ name: 'cc-shop', consistency: 'strong' });
  let removed = 0;
  let kept = 0;
  let seen = 0;
  try {
    const { blobs = [] } = await store.list();
    seen = blobs.length;
    const now = Date.now();
    for (const blob of blobs) {
      const key = blob.key;
      try {
        if (key.startsWith('rl:')) {
          await store.delete(key);
          removed += 1;
        } else if (key.startsWith('lock:')) {
          const lock = await store.get(key, { type: 'json' }).catch(() => null);
          if (!lock || now - Number(lock.at || 0) > 60 * 1000) {
            await store.delete(key);
            removed += 1;
          }
        } else if (key.startsWith('idem:')) {
          const rec = await store.get(key, { type: 'json' }).catch(() => null);
          const at = rec && rec.at ? new Date(rec.at).getTime() : 0;
          if (!at || now - at > 7 * DAY) {
            await store.delete(key);
            removed += 1;
          } else {
            kept += 1;
          }
        }
      } catch (err) {
        console.error('cleanup: could not tidy', key, err && err.message);
      }
    }
  } catch (err) {
    console.error('cleanup: list failed', err && err.message);
    return new Response(JSON.stringify({ ok: false, error: 'list failed' }), {
      status: 500,
      headers: { 'content-type': 'application/json' },
    });
  }
  console.log('cleanup: removed', removed, 'kept', kept, 'of', seen);
  return new Response(JSON.stringify({ ok: true, seen, removed, kept }), {
    headers: { 'content-type': 'application/json' },
  });
};
