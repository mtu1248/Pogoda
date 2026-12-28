// Pobieranie danych ze źródeł. Każda funkcja zwraca dane albo rzuca błąd – UI pokazuje, co się nie udało.
import { OM_HOURLY, AIRPORTS, EPPT } from './config.js';
import { nearest, haversine } from './assess.js';
import { metarItem, newestMetars, tafValid } from './metar.js';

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

async function getText(url, timeout = 15000, headers = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(url, { signal: ctl.signal, cache: 'no-store', headers });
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

// Zabezpieczenie: numer z naszej listy musi wskazywać w API stację o tej samej nazwie.
export const synopMatches = (st, name) => !!st && !!name && st.name.slice(0, 5).toLowerCase() === String(name).slice(0, 5).toLowerCase();

export function synopToObs(s) {
  const t = num(s.temperatura), rh = num(s.wilgotnosc_wzgledna);
  return {
    source: 'IMGW synop', station: s.stacja, id: s.id_stacji,
    time: `${s.data_pomiaru}T${String(s.godzina_pomiaru).padStart(2, '0')}:00Z`, // IMGW podaje UTC
    temp: t, hum: rh, dew: dewPoint(t, rh),
    wind10: num(s.predkosc_wiatru), dir10: num(s.kierunek_wiatru),
    precipSum: num(s.suma_opadu), // suma narastająca z wielu godzin, nie natężenie – nie wchodzi do oceny
    pressure: num(s.cisnienie)
  };
}

const utc = t => t ? t.replace(' ', 'T') + 'Z' : null;

// Opad z 10 minut -> mm/h. Jeden impuls deszczomierza (0,1 mm) to najmniejsza mierzalna ilość: znaczy „pada”,
// ale nie pozwala określić natężenia, więc liczymy go jako 0,1 mm/h zamiast 0,6.
export const rainRate = p => p == null ? null : p <= 0.1 ? p : +(p * 6).toFixed(1);

// Każdy parametr telemetrii ma własną datę i część bywa nieaktualna od tygodni (np. poryw_10min).
// Bierzemy tylko wartości z tej samej chwili co wiatr (temperatura przychodzi z opóźnieniem do ok. godziny).
export function meteoToObs(s) {
  const ref = utc(s.wiatr_srednia_predkosc_data || s.wilgotnosc_wzgledna_data || s.opad_10min_data);
  const val = (k, min) => { const d = utc(s[k + '_data']); return d && ref && Math.abs(new Date(d) - new Date(ref)) <= min * 60000 ? num(s[k]) : null; };
  const wind10 = val('wiatr_srednia_predkosc', 30), p10 = val('opad_10min', 30);
  const temp = val('temperatura_powietrza', 60), hum = val('wilgotnosc_wzgledna', 30);
  return {
    source: wind10 == null ? 'IMGW opad' : 'IMGW telemetria', rainOnly: wind10 == null, station: s.nazwa_stacji, id: s.kod_stacji,
    lat: num(s.lat), lon: num(s.lon),
    time: ref, // IMGW podaje UTC
    temp, hum, dew: dewPoint(temp, hum), wind10,
    gust10: val('wiatr_poryw_10min', 30) ?? val('wiatr_predkosc_maksymalna', 30),
    dir10: val('wiatr_kierunek', 30), precip10min: p10, precip: rainRate(p10)
  };
}

// Pełne listy stacji: jedno pobranie wystarcza dla wszystkich lokalizacji.
export const fetchImgwSynop = () => getJSON('https://danepubliczne.imgw.pl/api/data/synop');
export const fetchImgwMeteo = () => getJSON('https://danepubliczne.imgw.pl/api/data/meteo');

// Z telemetrii: n najbliższych stacji z wiatrem i do 2 najbliższych stacji opadowych (≤ 25 km), tylko świeże (≤ 90 min względem `now`).
export function pickMeteo(list, lat, lon, n = 2, now = Date.now()) {
  const near = list.map(meteoToObs).filter(o => o.lat != null && o.time && Math.abs(now - new Date(o.time)) < 90 * 60000)
    .map(o => ({ ...o, dist: haversine(lat, lon, o.lat, o.lon) })).sort((a, b) => a.dist - b.dist);
  return [...near.filter(o => !o.rainOnly).slice(0, n), ...near.filter(o => o.rainOnly && o.precip10min != null && o.dist <= 25).slice(0, 2)];
}

// ---------- METAR ----------
// Dolna granica natężenia [mm/h] wg klas WMO. „Słaby” znaczy tylko, że pada (do 2,5 mm/h), więc 0,1 jak jeden impuls deszczomierza.
const RATE = { DZ: { '-': 0.1, '': 0.1, '+': 0.5 }, RA: { '-': 0.1, '': 2.5, '+': 10 } };
const FORCE = { '-': 'słaby ', '': '', '+': 'silny ' }, FORCE_F = { '-': 'słaba ', '': '', '+': 'silna ' };
function rainOf(w) {
  const f = /^[-+]/.exec(w)?.[0] || '';
  if (/^VC|^RE/.test(w)) return null;
  if (/GR|GS/.test(w)) return { rate: 2.5, text: `grad (${w})` };
  if (/RA/.test(w)) return { rate: RATE.RA[f], text: `${FORCE[f]}${/SH/.test(w) ? 'przelotny ' : ''}deszcz (${w})` };
  if (/DZ/.test(w)) return { rate: RATE.DZ[f], text: `${FORCE_F[f]}mżawka (${w})` };
  return /UP/.test(w) ? { rate: 0.1, text: `opad nierozpoznany (${w})` } : null;
}

// Stan bieżący z depeszy. Prognoza TREND (TEMPO/BECMG) i uwagi RMK nie są pomiarem, więc odpadają.
export function parseMetarRaw(raw) {
  const o = { code: null, vis: null, wx: [], rain: null, near: null, ceiling: null };
  if (!raw) return o;
  const now = raw.split(/\s(?:TEMPO|BECMG|NOSIG|RMK)\b/)[0] + ' ';
  if (/\bCAVOK\b/.test(now)) o.vis = 10000;
  const mv = now.match(/\s(\d{4})(?:NDV)?\s/);
  if (o.vis == null && mv) o.vis = Number(mv[1]) === 9999 ? 10000 : Number(mv[1]);
  o.wx = (now.match(/\s([-+]|VC)?(?:TS|(MI|BC|PR|DR|BL|SH|TS|FZ)?(DZ|RA|SN|SG|PL|GR|GS|UP|BR|FG|FU|HZ)+|SH)(?=\s)/g) || []).map(s => s.trim());
  const here = o.wx.filter(w => !w.startsWith('VC')), has = re => here.some(w => re.test(w));
  if (has(/TS/)) o.code = 95;
  else if (has(/FZ(RA|DZ)/)) o.code = 66;
  else if (has(/SN|SG|PL/)) o.code = 73;
  else if (has(/^(FZ)?FG/)) o.code = 45;
  else if (has(/\+.*RA/)) o.code = 65;
  else if (has(/RA/)) o.code = 61;
  else if (has(/DZ/)) o.code = 53;
  o.rain = here.map(rainOf).filter(Boolean).sort((a, b) => b.rate - a.rate)[0] || null;
  // Zjawiska, które nie obejmują całego lotniska: tylko ostrzeżenie.
  const part = o.wx.find(w => /^(MI|BC|PR|VC)FG/.test(w)), ts = o.wx.find(w => /^VCTS/.test(w));
  o.near = ts ? { param: 'burza', text: `burza w pobliżu (${ts})` }
    : part ? { param: 'mgła', text: `${{ MI: 'mgła przyziemna', BC: 'płaty mgły', PR: 'mgła na części lotniska', VC: 'mgła w pobliżu' }[part.slice(0, 2)]} (${part})` } : null;
  const cb = now.match(/\b(BKN|OVC|VV)(\d{3})/);
  o.ceiling = cb ? Number(cb[2]) * 30.48 : null;
  return o;
}

// Depesza nie podaje wilgotności: wynika z temperatury i punktu rosy. Obie są w pełnych stopniach, stąd kilka punktów niepewności.
export function relHum(t, td) {
  if (t == null || td == null) return null;
  const a = 17.62, b = 243.12;
  return Math.min(100, 100 * Math.exp(a * td / (b + td) - a * t / (b + t)));
}
const calcHum = (t, td) => ({ hum: relHum(t, td), humCalc: true });

export function metarToObs(m) {
  const p = parseMetarRaw(m.rawOb);
  return {
    source: 'METAR', station: m.icaoId, name: m.name,
    time: m.obsTime ? new Date(m.obsTime * 1000).toISOString() : m.reportTime,
    temp: num(m.temp), dew: num(m.dewp), ...calcHum(num(m.temp), num(m.dewp)),
    wind10: m.wspd != null ? m.wspd * KT : null, gust10: m.wgst != null ? m.wgst * KT : null,
    dir10: typeof m.wdir === 'number' ? m.wdir : null,
    vis: p.vis, code: p.code, ceiling: p.ceiling, wx: p.wx, rain: p.rain, near: p.near, raw: m.rawOb
  };
}

// ---------- Dane zebrane przez GitHub Actions (gałąź `data`) ----------
const rawBase = repo => `https://raw.githubusercontent.com/${repo}/data/`;

// Z kluczem czytamy przez API (bez opóźnienia), bez klucza kopię z raw (do 5 min opóźnienia).
export async function fetchCollectedLatest(repo, token) {
  if (token) try {
    return JSON.parse(await getText(`https://api.github.com/repos/${repo}/contents/latest.json?ref=data`, 15000, { Accept: 'application/vnd.github.raw+json', Authorization: `Bearer ${token}` }));
  } catch { /* zapas: raw */ }
  return getJSON(rawBase(repo) + 'latest.json');
}

// Prośba o natychmiastowe zebranie danych (uruchamia workflow collect.yml; wymaga klucza z Contents: write).
export async function requestCollect(repo, token) {
  const r = await fetch(`https://api.github.com/repos/${repo}/dispatches`, {
    method: 'POST', headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ event_type: 'collect' })
  });
  if (!r.ok) throw new Error(r.status === 401 ? 'klucz GitHub wygasł lub jest nieprawidłowy' : `GitHub HTTP ${r.status}`);
}

// ---------- METAR/TAF bezpośrednio, bez zbieracza ----------
const MET = 'https://api.met.no/weatherapi/tafmetar/1.0/', ICAOS = AIRPORTS.map(a => a.icao).join(',');
const lines = t => t.split('\n').map(l => l.trim()).filter(Boolean);
export async function fetchMetars() {
  const all = lines(await getText(`${MET}metar.txt?icao=${ICAOS}`)).map(l => metarItem(l)).filter(Boolean);
  if (!all.length) throw new Error('brak depesz');
  return newestMetars(all);
}
export async function fetchTafs() {
  const by = new Map(); // depesze są od najstarszej
  for (const l of lines(await getText(`${MET}taf.txt?icao=${ICAOS}`))) {
    const raw = l.replace(/\s*=\s*$/, ''), id = /^(?:TAF\s+(?:AMD\s+|COR\s+)?)?([A-Z]{4})\s/.exec(raw);
    if (id) by.set(id[1], { icaoId: id[1], rawTAF: raw });
  }
  return [...by.values()];
}

// Archiwum METAR (Iowa Environmental Mesonet) – działa dla dowolnego dnia, także sprzed uruchomienia zbieracza. Daty UTC YYYY-MM-DD włącznie.
export async function fetchMetarHistory(icaos, from, to) {
  const end = new Date(Date.parse(to + 'T00:00Z') + 864e5).toISOString().slice(0, 10);
  const p = new URLSearchParams([...icaos.map(i => ['station', i]), ['data', 'metar'], ['tz', 'Etc/UTC'], ['format', 'onlycomma'], ['latlon', 'no'], ['report_type', '3'], ['report_type', '4']]);
  for (const [n, d] of [['1', from], ['2', end]]) { const [y, m, dd] = d.split('-'); p.set('year' + n, y); p.set('month' + n, +m); p.set('day' + n, +dd); }
  return parseMetarCsv(await getText('https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py?' + p, 40000));
}
export function parseMetarCsv(txt) {
  return lines(txt).map(l => /^([A-Z0-9]{3,4}),(\d{4}-\d\d-\d\d) (\d\d:\d\d),"?(.*?)"?$/.exec(l)).filter(Boolean)
    .map(m => metarItem(m[4], new Date(), `${m[2]}T${m[3]}:00.000Z`)).filter(Boolean);
}

// Archiwum dnia: plik JSONL, jedna migawka na linię.
export async function fetchCollectedDay(repo, ymd) {
  const [y, m] = ymd.split('-');
  const txt = await getText(`${rawBase(repo)}archive/${y}/${m}/${ymd}.jsonl`);
  return txt.split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

// Zapisane prognozy oblodzenia IMGW (przebiegi z danego dnia UTC), patrz collector/icing.mjs.
export async function fetchIcingDay(repo, ymd) {
  const [y, m] = ymd.split('-');
  return (await getText(`${rawBase(repo)}archive/${y}/${m}/icing-${ymd}.jsonl`)).split('\n').filter(Boolean).map(l => JSON.parse(l));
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
    time: stale ? p.metarT : p.t, temp: p.temp, dew: p.dew, ...calcHum(p.temp, p.dew),
    wind10: w.kt != null ? w.kt * KT : null, dir10: w.dir ?? null, gust10: gust != null ? gust * KT : null,
    pressure: p.qnh, vis: m.vis, code: m.code, ceiling: m.ceiling, wx: m.wx, rain: m.rain, near: m.near, raw: p.raw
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

export function nearestTafs(latest, lat, lon, n = 2, now = new Date()) {
  const near = nearest(AIRPORTS, lat, lon, 8);
  const by = new Map((latest?.taf || []).filter(t => tafValid(t.rawTAF, now)).map(t => [t.icaoId, t]));
  return near.filter(a => by.has(a.icao)).slice(0, n).map(a => ({ icao: a.icao, name: a.name, dist: a.dist, raw: by.get(a.icao).rawTAF }));
}
