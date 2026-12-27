// Klucze powiadomień i szyfrowanie adresów urządzeń (WebCrypto: działa w przeglądarce i w Node).
// Repo jest publiczne, więc adres subskrypcji trafia do push.json tylko zaszyfrowany (ECDH P-256 + HKDF + AES-GCM).
// Klucz prywatny zna wyłącznie sekret PUSH_KEY w GitHub Actions: "<klucz VAPID>.<klucz do odszyfrowania>".
const C = globalThis.crypto.subtle, EC = { name: 'ECDH', namedCurve: 'P-256' };
export const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const unb64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };

async function pair() {
  const k = await C.generateKey(EC, true, ['deriveBits']);
  return { pub: b64(await C.exportKey('raw', k.publicKey)), prv: (await C.exportKey('jwk', k.privateKey)).d };
}
export async function newKeys() {
  const v = await pair(), x = await pair();
  return { key: v.pub, box: x.pub, secret: `${v.prv}.${x.prv}` };
}
async function aes(privateKey, publicRaw, salt, use) {
  const pub = await C.importKey('raw', publicRaw, EC, false, []);
  const ikm = await C.importKey('raw', await C.deriveBits({ name: 'ECDH', public: pub }, privateKey, 256), 'HKDF', false, ['deriveKey']);
  return C.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: new TextEncoder().encode('pogoda-push-v1') }, ikm, { name: 'AES-GCM', length: 256 }, false, [use]);
}
export async function seal(boxPub, obj) {
  const k = await C.generateKey(EC, false, ['deriveBits']), eph = new Uint8Array(await C.exportKey('raw', k.publicKey));
  const iv = crypto.getRandomValues(new Uint8Array(12)), key = await aes(k.privateKey, unb64(boxPub), eph, 'encrypt');
  return b64(cat(eph, iv, new Uint8Array(await C.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(obj))))));
}
export async function unseal(boxPub, boxPrv, text) {
  const raw = unb64(text), pub = unb64(boxPub), eph = raw.slice(0, 65);
  const prv = await C.importKey('jwk', { kty: 'EC', crv: 'P-256', x: b64(pub.slice(1, 33)), y: b64(pub.slice(33)), d: boxPrv }, EC, false, ['deriveBits']);
  const key = await aes(prv, eph, eph, 'decrypt');
  return JSON.parse(new TextDecoder().decode(await C.decrypt({ name: 'AES-GCM', iv: raw.slice(65, 77) }, key, raw.slice(77))));
}
export const subId = async endpoint => b64(await C.digest('SHA-256', new TextEncoder().encode(endpoint))).slice(0, 16);
