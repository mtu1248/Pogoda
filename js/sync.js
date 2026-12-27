// Wspólne progi oceny: plik settings.json na gałęzi `data` repozytorium.
// Odczyt jest publiczny. Zapis wymaga klucza GitHub, który użytkownik wkleja na swoim urządzeniu (nigdy w kodzie).
import { DEFAULT_THRESHOLDS } from './config.js';

const FILE = 'settings.json', BRANCH = 'data';
const api = repo => `https://api.github.com/repos/${repo}/contents/${FILE}`;

// Tylko znane progi o właściwym typie; braki uzupełniają wartości domyślne.
export function cleanThresholds(t) {
  const out = { ...DEFAULT_THRESHOLDS };
  for (const k of Object.keys(out)) {
    const v = t?.[k];
    if (typeof v === typeof out[k] && (typeof v !== 'number' || Number.isFinite(v))) out[k] = v;
  }
  return out;
}

const parse = j => (j && j.thresholds && j.updated ? { updated: String(j.updated), thresholds: cleanThresholds(j.thresholds) } : null);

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

async function readApi(repo, token) {
  const r = await request(`${api(repo)}?ref=${BRANCH}`, { headers: headers(token) });
  if (r.status === 404) return { sha: null, data: null };
  if (!r.ok) throw fail(r.status);
  const j = await r.json();
  let data = null; try { data = parse(JSON.parse(atob(j.content.replace(/\s/g, '')))); } catch { /* uszkodzony plik */ }
  return { sha: j.sha, data };
}

// Zwraca { data } (null = nikt jeszcze nie zapisał). Gdy API odmówi (limit, zły klucz), czyta kopię z raw (opóźnienie do 5 min).
export async function pull(repo, token) {
  try { return { data: (await readApi(repo, token)).data }; }
  catch {
    const r = await request(`https://raw.githubusercontent.com/${repo}/${BRANCH}/${FILE}`);
    if (r.status === 404) return { data: null };
    if (!r.ok) throw fail(r.status);
    return { data: parse(await r.json()) };
  }
}

export async function push(repo, token, thresholds, updated) {
  const content = btoa(JSON.stringify({ v: 1, updated, thresholds: cleanThresholds(thresholds) }, null, 2) + '\n');
  for (let i = 0; ; i++) {
    const { sha } = await readApi(repo, token);
    const r = await request(api(repo), {
      method: 'PUT', headers: { ...headers(token), 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'progi oceny', branch: BRANCH, content, ...(sha ? { sha } : {}) })
    });
    if (r.ok) return;
    if ((r.status === 409 || r.status === 422) && i < 3) { await new Promise(s => setTimeout(s, 400 * (i + 1))); continue; } // równoległy zapis zbieracza
    throw fail(r.status);
  }
}

// Co zrobić po odczycie: 'adopt' – weź wspólne, 'push' – wyślij lokalne, 'none'.
export function decide(remote, local) {
  if (!remote) return local.pending && local.hasToken ? 'push' : 'none';
  if (remote.updated === local.updated) return 'none';
  if (!local.updated || remote.updated > local.updated) return 'adopt';
  return local.pending && local.hasToken ? 'push' : 'none';
}
