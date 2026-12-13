// Push notification helpers (the app side).
// The Cloudflare Worker (see /worker) stores your subscription and sends the pushes.

export const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

export function pushSupported() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export function permission() {
  return 'Notification' in window ? Notification.permission : 'unsupported';
}

function cleanUrl(url) { return (url || '').trim().replace(/\/+$/, ''); }

function b64urlToBytes(s) {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const bin = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function call(cfg, path, body) {
  const url = cleanUrl(cfg.workerUrl);
  if (!url) throw new Error('Add your Worker URL first (Settings → Notifications).');
  const res = await fetch(url + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.token || ''}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401) throw new Error('The Worker said the access code is wrong.');
  if (!res.ok) throw new Error(`Worker error ${res.status}: ${(await res.text()).slice(0, 120)}`);
  return res.json().catch(() => ({}));
}

export async function getSubscription() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

// Must be called from a button tap (iOS requires it).
export async function enablePush(cfg, payload) {
  if (!pushSupported()) {
    throw new Error(isIOS && !isStandalone()
      ? 'On iPhone, notifications only work after you add the app to your Home Screen.'
      : 'This browser does not support push notifications.');
  }
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notifications are blocked. You can allow them in iPhone Settings → Notifications → Passport.');
  const { key } = await call(cfg, '/vapid-public-key');
  if (!key) throw new Error('The Worker has no VAPID key yet. See README step 4.');
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  // If the server key changed, start fresh.
  if (sub && sub.options && sub.options.applicationServerKey) {
    const cur = new Uint8Array(sub.options.applicationServerKey);
    const want = b64urlToBytes(key);
    if (cur.length !== want.length || cur.some((v, i) => v !== want[i])) { await sub.unsubscribe(); sub = null; }
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlToBytes(key) });
  await call(cfg, '/subscribe', { subscription: sub.toJSON(), ...payload });
  return sub;
}

export async function disablePush(cfg) {
  const sub = await getSubscription();
  if (!sub) return;
  try { await call(cfg, '/unsubscribe', { endpoint: sub.endpoint }); } catch { /* still unsubscribe locally */ }
  await sub.unsubscribe();
}

// Keep the Worker up to date (current level, chosen times). Quietly ignores errors.
export async function syncPush(cfg, payload) {
  try {
    const sub = await getSubscription();
    if (!sub || !cfg.workerUrl) return false;
    await call(cfg, '/subscribe', { subscription: sub.toJSON(), ...payload });
    return true;
  } catch { return false; }
}

export async function sendTestPush(cfg) {
  const sub = await getSubscription();
  if (!sub) throw new Error('Turn notifications on first.');
  return call(cfg, '/test', { endpoint: sub.endpoint });
}
