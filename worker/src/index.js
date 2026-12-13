// Comfort Zone Passport — push notification Worker (Cloudflare, free plan).
//
// Routes (all except GET / and /vapid-public-key need "Authorization: Bearer <APP_TOKEN>"):
//   GET  /vapid-public-key  -> { key }
//   POST /subscribe         { subscription, prefs, level }  saves/updates your phone
//   POST /unsubscribe       { endpoint }
//   POST /test              { endpoint }  sends a test notification now
//
// A Cron Trigger runs every 15 minutes and sends whatever is due (see schedule.js).

import { sendPush } from './webpush.js';
import { dueNotifications } from './schedule.js';

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...headers } });

function cors(env, req) {
  const allowed = (env.ALLOWED_ORIGIN || '*').split(',').map((s) => s.trim());
  const origin = req.headers.get('Origin') || '';
  const allow = allowed.includes('*') ? '*' : allowed.includes(origin) ? origin : allowed[0];
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function authorized(req, env) {
  const got = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const want = env.APP_TOKEN || '';
  if (!want || got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < want.length; i++) diff |= got.charCodeAt(i) ^ want.charCodeAt(i);
  return diff === 0;
}

async function subId(endpoint) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint));
  return [...new Uint8Array(h)].slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function validSubscription(s) {
  try {
    return s && typeof s.endpoint === 'string' && new URL(s.endpoint).protocol === 'https:' &&
      s.keys && typeof s.keys.p256dh === 'string' && typeof s.keys.auth === 'string';
  } catch { return false; }
}

const vapidFrom = (env) => ({
  publicKey: env.VAPID_PUBLIC_KEY,
  privateKey: env.VAPID_PRIVATE_KEY,
  subject: env.VAPID_SUBJECT || 'mailto:passport@example.com',
});

async function deliver(env, id, record, message) {
  const res = await sendPush(record.subscription, message, vapidFrom(env));
  if (res.status === 404 || res.status === 410) {
    // The phone dropped this subscription; forget it.
    await env.PUSH_KV.delete(`sub:${id}`);
  }
  return res;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const h = cors(env, req);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });

    if (req.method === 'GET' && url.pathname === '/') return json({ ok: true, app: 'comfort-zone-passport' }, 200, h);
    if (req.method === 'GET' && url.pathname === '/vapid-public-key') return json({ key: env.VAPID_PUBLIC_KEY || null }, 200, h);

    if (req.method !== 'POST') return json({ error: 'Not found' }, 404, h);
    if (!authorized(req, env)) return json({ error: 'Unauthorized' }, 401, h);

    let body;
    try { body = await req.json(); } catch { return json({ error: 'Bad JSON' }, 400, h); }

    if (url.pathname === '/subscribe') {
      if (!validSubscription(body.subscription)) return json({ error: 'Bad subscription' }, 400, h);
      const id = await subId(body.subscription.endpoint);
      const level = Math.min(6, Math.max(1, parseInt(body.level, 10) || 1));
      await env.PUSH_KV.put(`sub:${id}`, JSON.stringify({
        subscription: body.subscription,
        prefs: body.prefs || null,
        level,
        updatedAt: new Date().toISOString(),
      }));
      return json({ ok: true, id }, 200, h);
    }

    if (url.pathname === '/unsubscribe') {
      if (typeof body.endpoint !== 'string') return json({ error: 'Missing endpoint' }, 400, h);
      await env.PUSH_KV.delete(`sub:${await subId(body.endpoint)}`);
      return json({ ok: true }, 200, h);
    }

    if (url.pathname === '/test') {
      if (typeof body.endpoint !== 'string') return json({ error: 'Missing endpoint' }, 400, h);
      const id = await subId(body.endpoint);
      const record = await env.PUSH_KV.get(`sub:${id}`, 'json');
      if (!record) return json({ error: 'Subscription not found. Turn notifications off and on again.' }, 404, h);
      const res = await deliver(env, id, record, {
        title: 'Passport is connected ✈️',
        body: 'Reminders will arrive at the times you picked.',
        url: './',
        tag: 'test',
      });
      if (!res.ok) return json({ error: `Push service said ${res.status}`, detail: (await res.text()).slice(0, 200) }, 502, h);
      return json({ ok: true }, 200, h);
    }

    return json({ error: 'Not found' }, 404, h);
  },

  async scheduled(event, env, ctx) {
    const now = new Date(event.scheduledTime || Date.now());
    const tz = env.TIMEZONE || 'America/New_York';
    let cursor;
    do {
      const page = await env.PUSH_KV.list({ prefix: 'sub:', cursor });
      cursor = page.list_complete ? null : page.cursor;
      for (const key of page.keys) {
        const record = await env.PUSH_KV.get(key.name, 'json');
        if (!record) continue;
        const id = key.name.slice(4);
        for (const n of dueNotifications(now, tz, record.prefs, record.level)) {
          // Never send the same reminder twice on the same day.
          const sentKey = `sent:${id}:${n.kind}:${n.dateKey}`;
          if (await env.PUSH_KV.get(sentKey)) continue;
          ctx.waitUntil((async () => {
            const res = await deliver(env, id, record, { title: n.title, body: n.body, url: n.url, tag: n.tag });
            if (res.ok) await env.PUSH_KV.put(sentKey, '1', { expirationTtl: 60 * 60 * 48 });
            else console.log('push failed', res.status, await res.text());
          })());
        }
      }
    } while (cursor);
  },
};
