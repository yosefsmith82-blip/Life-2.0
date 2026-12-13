import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { b64urlEncode } from '../src/webpush.js';

const subtle = globalThis.crypto.subtle;

function fakeKV() {
  const m = new Map();
  return {
    m,
    async get(k, type) { const v = m.get(k); return v == null ? null : type === 'json' ? JSON.parse(v) : v; },
    async put(k, v) { m.set(k, v); },
    async delete(k) { m.delete(k); },
    async list({ prefix }) { return { keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }; },
  };
}

async function makeEnv() {
  const kp = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return {
    PUSH_KV: fakeKV(),
    APP_TOKEN: 'secret-token-123',
    VAPID_PUBLIC_KEY: b64urlEncode(new Uint8Array(await subtle.exportKey('raw', kp.publicKey))),
    VAPID_PRIVATE_KEY: (await subtle.exportKey('jwk', kp.privateKey)).d,
    VAPID_SUBJECT: 'mailto:test@example.com',
    TIMEZONE: 'America/New_York',
  };
}

async function fakeSubscription() {
  const ua = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  return {
    endpoint: 'https://web.push.apple.com/QWERTY',
    keys: { p256dh: b64urlEncode(new Uint8Array(await subtle.exportKey('raw', ua.publicKey))), auth: b64urlEncode(crypto.getRandomValues(new Uint8Array(16))) },
  };
}

const post = (path, body, token) => new Request('https://w.example' + path, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body),
});

test('rejects requests without the access code', async () => {
  const env = await makeEnv();
  const res = await worker.fetch(post('/subscribe', {}, 'wrong'), env);
  assert.equal(res.status, 401);
  const res2 = await worker.fetch(post('/subscribe', {}), env);
  assert.equal(res2.status, 401);
});

test('serves the public key and CORS preflight', async () => {
  const env = await makeEnv();
  const r = await worker.fetch(new Request('https://w.example/vapid-public-key'), env);
  assert.equal((await r.json()).key, env.VAPID_PUBLIC_KEY);
  const o = await worker.fetch(new Request('https://w.example/subscribe', { method: 'OPTIONS', headers: { Origin: 'https://me.github.io' } }), env);
  assert.equal(o.status, 204);
  assert.match(o.headers.get('Access-Control-Allow-Headers'), /Authorization/);
});

test('subscribe, scheduled send (once per day), unsubscribe', async () => {
  const env = await makeEnv();
  const sub = await fakeSubscription();
  let res = await worker.fetch(post('/subscribe', { subscription: sub, prefs: null, level: 3 }, env.APP_TOKEN), env);
  assert.equal(res.status, 200);
  assert.equal([...env.PUSH_KV.m.keys()].filter((k) => k.startsWith('sub:')).length, 1);

  const sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => { sent.push({ url, init }); return new Response('', { status: 201 }); };
  try {
    const waits = [];
    const ctx = { waitUntil: (p) => waits.push(p) };
    // Tuesday Dec 15 2026, 12:30 pm in New York
    await worker.scheduled({ scheduledTime: Date.parse('2026-12-15T17:30:00Z') }, env, ctx);
    await Promise.all(waits);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].url, sub.endpoint);
    assert.equal(sent[0].init.headers['Content-Encoding'], 'aes128gcm');
    assert.match(sent[0].init.headers.Authorization, /^vapid t=.+, k=/);
    // Same window again: already sent today, so nothing new.
    await worker.scheduled({ scheduledTime: Date.parse('2026-12-15T17:35:00Z') }, env, ctx);
    await Promise.all(waits);
    assert.equal(sent.length, 1);
    // Saturday: nothing
    await worker.scheduled({ scheduledTime: Date.parse('2026-12-19T17:30:00Z') }, env, ctx);
    await Promise.all(waits);
    assert.equal(sent.length, 1);
  } finally { globalThis.fetch = realFetch; }

  res = await worker.fetch(post('/unsubscribe', { endpoint: sub.endpoint }, env.APP_TOKEN), env);
  assert.equal(res.status, 200);
  assert.equal([...env.PUSH_KV.m.keys()].filter((k) => k.startsWith('sub:')).length, 0);
});

test('forgets subscriptions the push service says are gone (410)', async () => {
  const env = await makeEnv();
  const sub = await fakeSubscription();
  await worker.fetch(post('/subscribe', { subscription: sub, level: 1 }, env.APP_TOKEN), env);
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response('gone', { status: 410 });
  try {
    const res = await worker.fetch(post('/test', { endpoint: sub.endpoint }, env.APP_TOKEN), env);
    assert.equal(res.status, 502);
  } finally { globalThis.fetch = realFetch; }
  assert.equal([...env.PUSH_KV.m.keys()].filter((k) => k.startsWith('sub:')).length, 0);
});
