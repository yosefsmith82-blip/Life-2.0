// Generates your VAPID keys and an access code. Run with:  node scripts/generate-keys.mjs
// Nothing is saved to disk. Copy each value into Cloudflare when Wrangler asks for it.
import { webcrypto as crypto } from 'node:crypto';

const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const publicKey = b64url(await crypto.subtle.exportKey('raw', kp.publicKey));
const { d: privateKey } = await crypto.subtle.exportKey('jwk', kp.privateKey);
const token = b64url(crypto.getRandomValues(new Uint8Array(24)));

console.log(`
Keep these private. Paste each one when Wrangler asks (see README, step 4).

VAPID_PUBLIC_KEY   ${publicKey}
VAPID_PRIVATE_KEY  ${privateKey}
APP_TOKEN          ${token}

Also save APP_TOKEN in your password manager: you type it into the app's
Settings → Notification server → Access code.
`);
