// Zbieracz danych uruchamiany przez GitHub Actions co ~15 min.
// Zapisuje: latest.json (ostatnia migawka) i archive/RRRR/MM/RRRR-MM-DD.jsonl (jedna linia = jedna migawka, data UTC).
// Uruchamiany w katalogu z checkoutem gałęzi `data`: node ../main/collector/collect.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePiotrkow } from './piotrkow.mjs';
import { saveIcing } from './icing.mjs';
import { DEFAULT_HUBS } from '../js/config.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(fs.readFileSync(path.join(here, 'stations.json'), 'utf8'));
const OUT = process.env.OUT_DIR || '.';

async function get(url, type = 'json', ms = 20000) {
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { 'User-Agent': 'pogoda-bsp-collector' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return type === 'json' ? await r.json() : type === 'bytes' ? new Uint8Array(await r.arrayBuffer()) : await r.text();
  } finally { clearTimeout(t); }
}
const dist = (a, b, c, d) => { const r = Math.PI / 180, x = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2; return 12742 * Math.asin(Math.sqrt(x)); };
const nearPoints = (lat, lon) => cfg.points.some(p => dist(p.lat, p.lon, +lat, +lon) <= cfg.radiusKm);

const snap = { t: new Date().toISOString(), errors: {} };
const ids = cfg.airports.join(',');

await Promise.all([
  get(`https://aviationweather.gov/api/data/metar?ids=${ids}&format=json`).then(a => {
    snap.metar = a.map(m => ({ icaoId: m.icaoId, obsTime: m.obsTime, temp: m.temp, dewp: m.dewp, wdir: m.wdir, wspd: m.wspd, wgst: m.wgst, visib: m.visib, rawOb: m.rawOb }));
  }).catch(e => snap.errors.metar = e.message),
  get(`https://aviationweather.gov/api/data/taf?ids=${ids}&format=json`).then(a => {
    snap.taf = a.map(t => ({ icaoId: t.icaoId, issueTime: t.issueTime, rawTAF: t.rawTAF }));
  }).catch(e => snap.errors.taf = e.message),
  get('https://danepubliczne.imgw.pl/api/data/synop').then(a => {
    snap.synop = a.filter(s => cfg.synopIds.includes(+s.id_stacji));
  }).catch(e => snap.errors.synop = e.message),
  get('https://danepubliczne.imgw.pl/api/data/meteo').then(a => {
    snap.meteo = a.filter(s => s.lat && s.lon && nearPoints(s.lat, s.lon));
  }).catch(e => snap.errors.meteo = e.message),
  cfg.piotrkowUrl ? get(cfg.piotrkowUrl, 'text', 15000).then(html => { snap.piotrkow = parsePiotrkow(html); }).catch(e => snap.piotrkow = { t: snap.t, error: e.message }) : null
]);

if (!Object.keys(snap.errors).length) delete snap.errors;
fs.writeFileSync(path.join(OUT, 'latest.json'), JSON.stringify(snap));
const d = snap.t.slice(0, 10), [y, m] = d.split('-');
const dir = path.join(OUT, 'archive', y, m);
fs.mkdirSync(dir, { recursive: true });
fs.appendFileSync(path.join(dir, d + '.jsonl'), JSON.stringify(snap) + '\n');
// Prognoza oblodzenia dla wspólnej listy lokalizacji. Błąd nie może zatrzymać zapisu pomiarów.
try {
  let hubs = DEFAULT_HUBS;
  try { hubs = JSON.parse(fs.readFileSync(path.join(OUT, 'hubs.json'), 'utf8')).hubs.filter(h => !h.del); } catch { /* brak listy: domyślne */ }
  console.log('oblodzenie:', await saveIcing(OUT, hubs, p => get('https://aviation-api.imgw.pl' + p, p.endsWith('.GIF') ? 'bytes' : 'json')));
} catch (e) { console.log('::warning::oblodzenie IMGW:', e.message); }

console.log('OK', snap.t, 'metar', snap.metar?.length, 'synop', snap.synop?.length, 'meteo', snap.meteo?.length, 'errors', snap.errors || {});
