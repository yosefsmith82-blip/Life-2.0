// Run with:  cd worker && npm test   (needs Node 20+)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { encryptPayload, vapidAuthHeader, b64urlDecode, b64urlEncode } from '../src/webpush.js';

if (!globalThis.crypto) globalThis.crypto = webcrypto;
const subtle = globalThis.crypto.subtle;

async function importEcdh(pubB64, privB64) {
  const pub = b64urlDecode(pubB64);
  const jwk = { kty: 'EC', crv: 'P-256', x: b64urlEncode(pub.slice(1, 33)), y: b64urlEncode(pub.slice(33)), d: privB64, ext: true };
  return {
    privateKey: await subtle.importKey('jwk', jwk, { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']),
    publicKey: await subtle.importKey('raw', pub, { name: 'ECDH', namedCurve: 'P-256' }, true, []),
  };
}

// RFC 8291, Appendix A: the official worked example.
test('encryption matches the RFC 8291 example byte for byte', async () => {
  const serverKeys = await importEcdh(
    'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
    'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  );
  const body = await encryptPayload(
    { endpoint: 'https://push.example.net/x', keys: { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' } },
    'When I grow up, I want to be a watermelon',
    { salt: b64urlDecode('DGv6ra1nlYgDCS1FRnbzlw'), serverKeys },
  );
  assert.equal(
    b64urlEncode(body),
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
  );
});

test('a phone can decrypt a random message (round trip)', async () => {
  const ua = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const uaPub = new Uint8Array(await subtle.exportKey('raw', ua.publicKey));
  const auth = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const msg = JSON.stringify({ title: "Today's challenge", body: 'Say hi to the barista ☕️' });
  const body = await encryptPayload({ endpoint: 'https://x', keys: { p256dh: b64urlEncode(uaPub), auth: b64urlEncode(auth) } }, msg);

  // Receiver side, per RFC 8291 section 3.4
  const salt = body.slice(0, 16);
  const idlen = body[20];
  const asPub = body.slice(21, 21 + idlen);
  const ct = body.slice(21 + idlen);
  const asKey = await subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await subtle.deriveBits({ name: 'ECDH', public: asKey }, ua.privateKey, 256));
  const te = new TextEncoder();
  const hk = async (s, ikm, info, n) => new Uint8Array(await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: s, info }, await subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']), n * 8));
  const ikm = await hk(auth, ecdh, new Uint8Array([...te.encode('WebPush: info\0'), ...uaPub, ...asPub]), 32);
  const cek = await hk(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hk(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12);
  const pt = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: nonce }, await subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']), ct));
  assert.equal(pt.at(-1), 2);
  assert.equal(new TextDecoder().decode(pt.slice(0, -1)), msg);
});

test('VAPID header carries a valid ES256 signature', async () => {
  const kp = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const publicKey = b64urlEncode(new Uint8Array(await subtle.exportKey('raw', kp.publicKey)));
  const { d } = await subtle.exportKey('jwk', kp.privateKey);
  const h = await vapidAuthHeader('https://web.push.apple.com/abc', { publicKey, privateKey: d, subject: 'mailto:test@example.com' });
  const m = h.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.ok(m);
  assert.equal(m[2], publicKey);
  const [hd, cl, sig] = m[1].split('.');
  const claims = JSON.parse(new TextDecoder().decode(b64urlDecode(cl)));
  assert.equal(claims.aud, 'https://web.push.apple.com');
  assert.equal(claims.sub, 'mailto:test@example.com');
  assert.ok(claims.exp > Date.now() / 1000);
  const ok = await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, kp.publicKey, b64urlDecode(sig), new TextEncoder().encode(`${hd}.${cl}`));
  assert.ok(ok);
});
