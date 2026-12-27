// Pobieranie danych ze źródeł. Każda funkcja zwraca dane albo rzuca błąd – UI pokazuje, co się nie udało.
import { OM_HOURLY, AIRPORTS, IMGW_SYNOP, EPPT } from './config.js';
import { nearest, haversine } from './assess.js';

const TZ = 'Europe/Warsaw';
const KT = 0.514444;

async function getJSON(url, timeout = 15000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(url, { signal: ctl.signal, cache: 'no-store' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally { clearTimeout(t); }
}

async function getText(url, timeout = 15000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(url, { signal: ctl.signal, cache: 'no-store' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.text();
  } finally { clearTimeout(t); }
}

function omParams(lat, lon, model) {
  const p = new URLSearchParams({
    latitude: lat.toFixed(4), longitude: lon.toFixed(4),
    hourly: OM_HOURLY.join(','), daily: 'sunrise,sunset',
    timezone: TZ, wind_speed_unit: 'ms'
  });
  if (model && model !== 'best_match') p.set('models', model);
  return p;
}

// Prognoza: 24 h wstecz + 72 h naprzód.
export async function fetchForecast(lat, lon, model) {
  const p = omParams(lat, lon, model);
  p.set('past_days', '1'); p.set('forecast_days', '4');
  return getJSON('https://api.open-meteo.com/v1/forecast?' + p);
}

// Historia modelowa (archiwum prognoz Open-Meteo, od ok. 2022). Daty w formacie YYYY-MM-DD.
export async function fetchHistory(lat, lon, startDate, endDate, model) {
  const p = omParams(lat, lon, model);
  p.set('start_date', startDate); p.set('end_date', endDate);
  try {
    return await getJSON('https://historical-forecast-api.open-meteo.com/v1/forecast?' + p);
  } catch (e) {
    // zapas: zwykłe API prognozy też przyjmuje start/end dla ostatnich tygodni
    return getJSON('https://api.open-meteo.com/v1/forecast?' + p);
  }
}

// ---------- IMGW ----------
export function dewPoint(t, rh) {
  if (t == null || rh == null || rh <= 0) return null;
  const a = 17.62, b = 243.12, g = Math.log(rh / 100) + a * t / (b + t);
  return b * g / (a - g);
}

const num = v => (v === null || v === undefined || v === '' ? null : Number(v));

export function synopToObs(s) {
  const t = num(s.temperatura), rh = num(s.wilgotnosc_wzgledna);
  return {
    source: 'IMGW synop', station: s.stacja, id: s.id_stacji,
    time: `${s.data_pomiaru}T${String(s.godzina_pomiaru).padStart(2, '0')}:00Z`, // IMGW podaje UTC
    temp: t, hum: rh, dew: dewPoint(t, rh),
    wind10: num(s.predkosc_wiatru), dir10: num(s.kierunek_wiatru),
    precip: num(s.suma_opadu), pressure: num(s.cisnienie)
  };
}

const utc = t => t ? t.replace(' ', 'T') + 'Z' : null;

export function meteoToObs(s) {
  return {
    source: 'IMGW telemetria', station: s.nazwa_stacji, id: s.kod_stacji,
    lat: num(s.lat), lon: num(s.lon),
    time: utc(s.wiatr_srednia_predkosc_data || s.wilgotnosc_wzgledna_data), // IMGW podaje UTC
    hum: num(s.wilgotnosc_wzgledna), wind10: num(s.wiatr_srednia_predkosc),
    gust10: num(s.wiatr_poryw_10min) ?? num(s.wiatr_predkosc_maksymalna),
    dir10: num(s.wiatr_kierunek), precip10min: num(s.opad_10min)
  };
}

export async function fetchImgwSynop(lat, lon, n = 2) {
  const st = nearest(IMGW_SYNOP, lat, lon, n);
  const all = await Promise.allSettled(st.map(s => getJSON(`https://danepubliczne.imgw.pl/api/data/synop/id/${s.id}`)));
  return all.map((r, i) => r.status === 'fulfilled' ? { ...synopToObs(r.value), dist: st[i].dist } : null).filter(Boolean);
}

export async function fetchImgwMeteo(lat, lon, n = 2) {
  const all = await getJSON('https://danepubliczne.imgw.pl/api/data/meteo');
  return all.map(meteoToObs).filter(o => o.lat != null && o.wind10 != null)
    .map(o => ({ ...o, dist: haversine(lat, lon, o.lat, o.lon) }))
    .sort((a, b) => a.dist - b.dist).slice(0, n);
}

// ---------- METAR ----------
export function parseMetarRaw(raw) {
  const o = { code: null, vis: null, wx: [] };
  if (!raw) return o;
  if (/\bCAVOK\b/.test(raw)) o.vis = 10000;
  const mv = raw.match(/\s(\d{4})(?:NDV)?\s/);
  if (o.vis == null && mv) o.vis = Number(mv[1]) === 9999 ? 10000 : Number(mv[1]);
  const wx = raw.match(/\s([-+]|VC)?(MI|BC|PR|DR|BL|SH|TS|FZ)?(DZ|RA|SN|SG|PL|GR|GS|UP|BR|FG|FU|HZ)+\b/g) || [];
  o.wx = wx.map(s => s.trim());
  const has = re => o.wx.some(w => re.test(w));
  if (has(/TS/)) o.code = 95;
  else if (has(/FZ(RA|DZ)/)) o.code = 66;
  else if (has(/SN|SG|PL/)) o.code = 73;
  else if (has(/FG/) && !has(/^VC/)) o.code = 45;
  else if (has(/\+.*RA/)) o.code = 65;
  else if (has(/RA/)) o.code = 61;
  else if (has(/DZ/)) o.code = 53;
  const cb = raw.match(/\b(BKN|OVC|VV)(\d{3})/);
  o.ceiling = cb ? Number(cb[2]) * 30.48 : null;
  return o;
}

export function metarToObs(m) {
  const p = parseMetarRaw(m.rawOb);
  return {
    source: 'METAR', station: m.icaoId, name: m.name,
    time: m.obsTime ? new Date(m.obsTime * 1000).toISOString() : m.reportTime,
    temp: num(m.temp), dew: num(m.dewp),
    wind10: m.wspd != null ? m.wspd * KT : null, gust10: m.wgst != null ? m.wgst * KT : null,
    dir10: typeof m.wdir === 'number' ? m.wdir : null,
    vis: p.vis, code: p.code, ceiling: p.ceiling, wx: p.wx, raw: m.rawOb
  };
}

// ---------- Dane zebrane przez GitHub Actions (gałąź `data`) ----------
const rawBase = repo => `https://raw.githubusercontent.com/${repo}/data/`;

export async function fetchCollectedLatest(repo) {
  return getJSON(rawBase(repo) + 'latest.json');
}

// Archiwum dnia: plik JSONL, jedna migawka na linię.
export async function fetchCollectedDay(repo, ymd) {
  const [y, m] = ymd.split('-');
  const txt = await getText(`${rawBase(repo)}archive/${y}/${m}/${ymd}.jsonl`);
  return txt.split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

// Stacja lotniska Piotrków. Wiatr = średnia 10-min; poryw tylko z METAR albo gdy chwilowy wyraźnie przekracza średnią.
// Gdy depesza na stacji jest starsza niż 90 min, stacja stoi: podajemy czas depeszy, więc pomiar nie wejdzie do oceny.
export function piotrkowToObs(p) {
  if (!p || p.error || (p.temp == null && p.avg10?.kt == null && p.avg2?.kt == null)) return null; // także stare migawki z samym tekstem
  const w = p.avg10?.kt != null ? p.avg10 : p.avg2 || {};
  const inst = p.inst?.kt ?? null, g = /\d{2}G(\d{2,3})KT/.exec(p.raw || '');
  const gust = g ? Number(g[1]) : inst != null && w.kt != null && inst > w.kt * 1.4 ? inst : null;
  const stale = p.metarT && new Date(p.t) - new Date(p.metarT) > 90 * 60000;
  const m = parseMetarRaw(p.raw);
  return {
    source: 'Lotnisko', station: EPPT.icao, name: 'Piotrków', lat: EPPT.lat, lon: EPPT.lon,
    time: stale ? p.metarT : p.t, temp: p.temp, dew: p.dew,
    wind10: w.kt != null ? w.kt * KT : null, dir10: w.dir ?? null, gust10: gust != null ? gust * KT : null,
    pressure: p.qnh, vis: m.vis, code: m.code, ceiling: m.ceiling, wx: m.wx, raw: p.raw
  };
}

export function piotrkowNear(snap, lat, lon) {
  const o = piotrkowToObs(snap?.piotrkow), dist = haversine(lat, lon, EPPT.lat, EPPT.lon);
  return o && dist <= EPPT.maxKm ? [{ ...o, dist }] : [];
}

// Najbliższe METAR-y z pakietu zebranego przez Actions.
export function nearestMetars(latest, lat, lon, n = 3) {
  const near = nearest(AIRPORTS, lat, lon, 8);
  const by = new Map((latest?.metar || []).map(m => [m.icaoId, m]));
  return near.filter(a => by.has(a.icao)).slice(0, n).map(a => ({ ...metarToObs(by.get(a.icao)), dist: a.dist, name: a.name }));
}

export function nearestTafs(latest, lat, lon, n = 2) {
  const near = nearest(AIRPORTS, lat, lon, 8);
  const by = new Map((latest?.taf || []).map(t => [t.icaoId, t]));
  return near.filter(a => by.has(a.icao)).slice(0, n).map(a => ({ icao: a.icao, name: a.name, dist: a.dist, raw: by.get(a.icao).rawTAF }));
}
