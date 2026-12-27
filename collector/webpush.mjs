// Wysyłka Web Push bez bibliotek: szyfrowanie treści (RFC 8291, aes128gcm) i podpis VAPID (RFC 8292).
import crypto from 'node:crypto';
const b64 = b => Buffer.from(b).toString('base64url'), un = s => Buffer.from(s, 'base64url');
const hkdf = (salt, ikm, info, n) => Buffer.from(crypto.hkdfSync('sha256', ikm, salt, info, n));

export function publicKey(prv) { const e = crypto.createECDH('prime256v1'); e.setPrivateKey(un(prv)); return b64(e.getPublicKey()); }

export function encrypt(text, p256dh, auth, { salt = crypto.randomBytes(16), prv = null } = {}) {
  const e = crypto.createECDH('prime256v1'); if (prv) e.setPrivateKey(prv); else e.generateKeys();
  const ua = un(p256dh), as = e.getPublicKey();
  const ikm = hkdf(un(auth), e.computeSecret(ua), Buffer.concat([Buffer.from('WebPush: info\0'), ua, as]), 32);
  const c = crypto.createCipheriv('aes-128-gcm', hkdf(salt, ikm, 'Content-Encoding: aes128gcm\0', 16), hkdf(salt, ikm, 'Content-Encoding: nonce\0', 12));
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([as.length]), as, c.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), c.final(), c.getAuthTag()]);
}

export function vapid(endpoint, prv, subject, now = Date.now()) {
  const pub = publicKey(prv), raw = un(pub);
  const key = crypto.createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: b64(raw.subarray(1, 33)), y: b64(raw.subarray(33)), d: prv } });
  const head = [{ typ: 'JWT', alg: 'ES256' }, { aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject }].map(x => b64(JSON.stringify(x))).join('.');
  return `vapid t=${head}.${b64(crypto.sign('sha256', Buffer.from(head), { key, dsaEncoding: 'ieee-p1363' }))}, k=${pub}`;
}

// Zwraca kod HTTP usługi powiadomień (201 = przyjęte, 404/410 = urządzenie wyrejestrowane).
export async function send(sub, payload, prv, subject, ttl) {
  if (!/^https:\/\//.test(sub.endpoint)) return 400;
  const r = await fetch(sub.endpoint, {
    method: 'POST', signal: AbortSignal.timeout(15000), body: encrypt(JSON.stringify(payload), sub.p256dh, sub.auth),
    headers: { Authorization: vapid(sub.endpoint, prv, subject), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(ttl), Urgency: 'high' }
  });
  return r.status;
}
