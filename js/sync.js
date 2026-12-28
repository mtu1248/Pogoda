// Dane wspólne dla wszystkich przeglądarek, na gałęzi `data` repozytorium:
//   settings.json – minima, hubs.json – lokalizacje.
// Odczyt jest publiczny. Zapis wymaga klucza GitHub, który użytkownik wkleja na swoim urządzeniu (nigdy w kodzie).
import { DEFAULT_THRESHOLDS, DEFAULT_HUB_MINIMA } from './config.js';

const BRANCH = 'data';
const api = (repo, file) => `https://api.github.com/repos/${repo}/contents/${file}`;

// Własne minima obiektu: tylko znane pola o właściwym typie, w stałej kolejności. Brak pola = obowiązuje wspólne.
export function cleanMinima(t) {
  const out = {};
  for (const [k, d] of Object.entries(DEFAULT_THRESHOLDS)) {
    const v = t?.[k];
    if (typeof v === typeof d && (typeof v !== 'number' || Number.isFinite(v))) out[k] = v;
  }
  return out;
}
// Wspólne minima: braki uzupełniają wartości domyślne.
export const cleanThresholds = t => ({ ...DEFAULT_THRESHOLDS, ...cleanMinima(t) });

// Minima własne obiektu (zapisane w aplikacji, a bez zapisu startowe) i minima obowiązujące = wspólne + własne.
export const ownMinima = hub => hub?.min ?? DEFAULT_HUB_MINIMA[hub?.id] ?? {};
export const minimaFor = (hub, shared) => ({ ...shared, ...ownMinima(hub) });

// Lokalizacja: { id, name, lat, lon, min, u } (min = własne minima, {} = same wspólne) albo ślad po usuniętej { id, del: true, u }. u = czas zmiany (ISO), brak = wartość startowa.
export function cleanHubs(list) {
  const okNum = (v, max) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= max;
  return (Array.isArray(list) ? list : []).filter(h => h && /^[\w-]{1,40}$/.test(h.id)).map(h => {
    const u = typeof h.u === 'string' ? { u: h.u } : {};
    if (h.del) return { id: h.id, del: true, ...u };
    if (typeof h.name !== 'string' || !h.name.trim() || !okNum(h.lat, 90) || !okNum(h.lon, 180)) return null;
    return { id: h.id, name: h.name.trim().slice(0, 80), lat: h.lat, lon: h.lon, ...(h.min && typeof h.min === 'object' ? { min: cleanMinima(h.min) } : {}), ...u };
  }).filter(Boolean);
}

// Łączenie list: dla każdej lokalizacji wygrywa nowsza zmiana, przy remisie wersja wspólna. Dzięki temu
// dwie osoby dodające różne miejsca (także offline) nie kasują sobie wpisów.
export function mergeHubs(remote, local) {
  const by = new Map(cleanHubs(remote).map(h => [h.id, h]));
  for (const h of cleanHubs(local)) { const r = by.get(h.id); if (!r || (h.u || '') > (r.u || '')) by.set(h.id, h); }
  return [...by.values()];
}
export const sameHubs = (a, b) => JSON.stringify(cleanHubs(a)) === JSON.stringify(cleanHubs(b));

export const MINIMA = {
  file: 'settings.json', message: 'minima',
  parse: j => (j?.thresholds && j.updated ? { updated: String(j.updated), thresholds: cleanThresholds(j.thresholds) } : null),
  dump: d => ({ v: 1, updated: d.updated, thresholds: cleanThresholds(d.thresholds) })
};
export const HUBS = {
  file: 'hubs.json', message: 'lokalizacje',
  parse: j => (Array.isArray(j?.hubs) ? cleanHubs(j.hubs) : null),
  dump: d => ({ v: 1, hubs: cleanHubs(d) })
};

// base64 w UTF-8 (polskie litery w nazwach).
const enc = s => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const dec = b => new TextDecoder().decode(Uint8Array.from(atob(b.replace(/\s/g, '')), c => c.charCodeAt(0)));

async function request(url, opt = {}) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 15000);
  try { return await fetch(url, { cache: 'no-store', ...opt, signal: ctl.signal }); } finally { clearTimeout(t); }
}
const headers = token => ({ Accept: 'application/vnd.github+json', ...(token ? { Authorization: `Bearer ${token}` } : {}) });

function fail(status) {
  const e = new Error({
    401: 'klucz GitHub jest nieprawidłowy albo wygasł',
    403: 'klucz GitHub nie ma prawa zapisu (Contents: Read and write)',
    404: 'klucz GitHub nie obejmuje tego repozytorium'
  }[status] || `GitHub HTTP ${status}`);
  e.status = status; return e;
}

async function readApi(repo, token, kind) {
  const r = await request(`${api(repo, kind.file)}?ref=${BRANCH}`, { headers: headers(token) });
  if (r.status === 404) return { sha: null, data: null };
  if (!r.ok) throw fail(r.status);
  const j = await r.json();
  let data = null; try { data = kind.parse(JSON.parse(dec(j.content))); } catch { /* uszkodzony plik */ }
  return { sha: j.sha, data };
}

// Zwraca { data } (null = nikt jeszcze nie zapisał). Gdy API odmówi (limit, zły klucz), czyta kopię z raw (opóźnienie do 5 min).
export async function pull(repo, token, kind) {
  try { return { data: (await readApi(repo, token, kind)).data }; }
  catch {
    const r = await request(`https://raw.githubusercontent.com/${repo}/${BRANCH}/${kind.file}`);
    if (r.status === 404) return { data: null };
    if (!r.ok) throw fail(r.status);
    return { data: kind.parse(await r.json()) };
  }
}

// make(aktualne dane z GitHuba) -> dane do zapisu; wywoływane ponownie, gdy ktoś zapisał w międzyczasie.
export async function push(repo, token, kind, make) {
  for (let i = 0; ; i++) {
    const { sha, data } = await readApi(repo, token, kind);
    const value = make(data);
    const r = await request(api(repo, kind.file), {
      method: 'PUT', headers: { ...headers(token), 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: kind.message, branch: BRANCH, content: enc(JSON.stringify(kind.dump(value), null, 2) + '\n'), ...(sha ? { sha } : {}) })
    });
    if (r.ok) return value;
    if ((r.status === 409 || r.status === 422) && i < 3) { await new Promise(s => setTimeout(s, 400 * (i + 1))); continue; } // równoległy zapis
    throw fail(r.status);
  }
}

// Minima po odczycie: 'adopt' – weź wspólne, 'push' – wyślij lokalne, 'none'.
export function decide(remote, local) {
  if (!remote) return local.pending && local.hasToken ? 'push' : 'none';
  if (remote.updated === local.updated) return 'none';
  if (!local.updated || remote.updated > local.updated) return 'adopt';
  return local.pending && local.hasToken ? 'push' : 'none';
}
