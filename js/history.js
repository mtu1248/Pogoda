// Ocena minionego okresu: model + pomiary z archiwum, godzina po godzinie. Wspólne dla Historii i raportu wszystkich lokalizacji. Bez DOM.
import { AIRPORTS, IMGW_SYNOP } from './config.js';
import { ICING_WARN, icingRange } from './icing.js';
import { assess, haversine, nearest, obsWithProfile, omToHours } from './assess.js';
import * as src from './sources.js';

export const NEAR_KM = 40;   // pomiary do tej odległości wchodzą do oceny (tak samo jak w „Teraz”)

// ---------- czas ----------
const fmtParts = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Warsaw', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
export const warsaw = (d = new Date()) => fmtParts.format(d).replace(' ', 'T');   // "YYYY-MM-DDTHH:mm" czasu polskiego
export const hourKey = s => s.slice(0, 13);                                       // "YYYY-MM-DDTHH"
const H = 3600e3, asUtc = s => Date.parse(s.slice(0, 16) + ':00Z'), iso = ms => new Date(ms).toISOString();
export const addHours = (s, n) => iso(asUtc(s) + n * H).slice(0, 16);
export const addDays = (ymd, n) => iso(Date.parse(ymd + 'T00:00Z') + n * 24 * H).slice(0, 10);

// Pełne godziny okresu [from, to): koniec 06:00 oznacza, że ostatnia jest godzina 05:00.
export function rangeHours(from, to) {
  const out = [];
  for (let t = asUtc(hourKey(from) + ':00'); t < asUtc(to); t += H) out.push(iso(t).slice(0, 16));
  return out;
}
// Dni archiwum (UTC) potrzebne dla okresu w czasie polskim (UTC+1 lub +2), z zapasem na migawkę zapisaną po fakcie.
export function utcDays(from, to) {
  const out = [], last = iso(asUtc(to)).slice(0, 10);
  for (let d = iso(asUtc(from) - 2 * H).slice(0, 10); d <= last; d = addDays(d, 1)) out.push(d);
  return out;
}
// Ostatnie n okresów o podanych godzinach (np. 20:00–06:00), od najnowszego; tylko już rozpoczęte.
export function recentNights(now, tFrom, tTo, n = 7) {
  const out = [];
  for (let d = now.slice(0, 10); out.length < n; d = addDays(d, -1)) {
    const from = `${d}T${tFrom}`;
    if (from < now) out.push({ from, to: `${tTo > tFrom ? d : addDays(d, 1)}T${tTo}` });
  }
  return out;
}

// ---------- archiwum pomiarów ----------
const SYNOP_BY_ID = new Map(IMGW_SYNOP.map(s => [s.id, s]));
export function nearestFrom(list, lat, lon, n) {
  return list.map(o => {
    if (o.lat == null) { const st = SYNOP_BY_ID.get(+o.id); if (src.synopMatches(st, o.station)) return { ...o, lat: st.lat, lon: st.lon }; }
    return o;
  }).filter(o => o.lat != null).map(o => ({ ...o, dist: haversine(lat, lon, o.lat, o.lon) }))
    .sort((a, b) => a.dist - b.dist).slice(0, n);
}

const dayCache = new Map(); // zamknięte dni już się nie zmieniają
async function archiveDay(repo, day, fetchDay = src.fetchCollectedDay, closeAfter = H) {
  const k = fetchDay.name + repo + day;
  if (dayCache.has(k)) return dayCache.get(k);
  let snaps;
  try { snaps = await fetchDay(repo, day); }
  catch (e) { if (e.message !== 'HTTP 404') throw e; snaps = []; } // 404 = z tego dnia nie ma archiwum
  if (day < iso(Date.now() - closeAfter).slice(0, 10)) dayCache.set(k, snaps);
  return snaps;
}
const airportsNear = l => nearest(AIRPORTS, l.lat, l.lon, 4).filter(a => a.dist <= 80);

// Jedno pobranie dla wszystkich lokalizacji: migawki zbieracza + METAR z archiwum IEM (dla każdego dnia).
export async function loadArchive(repo, locs, from, to) {
  const days = utcDays(from, to), icaos = [...new Set(locs.flatMap(airportsNear).map(a => a.icao))], errs = [];
  const [icing, metars, ...parts] = await Promise.allSettled([
    // przebieg sięga ok. 21 h naprzód, więc potrzebny jest też poprzedni dzień
    Promise.all([addDays(days[0], -1), ...days].map(d => archiveDay(repo, d, src.fetchIcingDay, 8 * H))),
   
    icaos.length ? src.fetchMetarHistory(icaos, days[0], days.at(-1)) : [], ...days.map(d => archiveDay(repo, d))]);
  if (metars.status === 'rejected') errs.push('archiwum METAR: ' + metars.reason.message);
  const bad = parts.find(p => p.status === 'rejected');
  if (bad) errs.push('archiwum IMGW i Piotrkowa: ' + bad.reason.message);
  if (icing.status === 'rejected') errs.push('zapis prognoz oblodzenia: ' + icing.reason.message);
  return { icing: (icing.value || []).flat(), snaps: parts.flatMap(p => p.value || []), metars: metars.value || [], errs };
}

// Ryzyko oblodzenia, które IMGW podawał przed daną godziną: z najnowszego przebiegu zapisanego przed jej początkiem.
export function withPastIcing({ lat, lon }, hours, runsSaved = []) {
  const list = runsSaved.map(r => ({ run: Date.parse(r.run), saved: Date.parse(r.saved), v: r.pts.find(p => haversine(lat, lon, p.lat, p.lon) < 2)?.v })).filter(r => r.v).sort((a, b) => b.run - a.run);
  if (!list.length) return hours;
  const by = new Map();
  for (const r of [...list].reverse()) r.v.forEach((c, i) => { const t = r.run + i * H; if (c != null && r.saved <= t) by.set(hourKey(warsaw(new Date(t))), c); });
  return hours.map(h => by.has(hourKey(h.time)) ? { ...h, icing: by.get(hourKey(h.time)) } : h);
}
// Jedno zdanie do raportu: czy pilot miał ostrzeżenie o oblodzeniu.
export function icingNote(hours) {
  const got = hours.map(h => h.model?.icing).filter(c => c != null), warned = got.filter(c => c >= ICING_WARN);
  if (!got.length) return { warned: false, text: 'Prognoza oblodzenia IMGW: brak zapisu dla tego okresu.' };
  const part = got.length < hours.length ? ` Zapis obejmuje ${got.length} z ${hours.length} h.` : '';
  return warned.length ? { warned: true, text: `IMGW ostrzegał o oblodzeniu do 450 m przez ${warned.length} h, ryzyko do ${icingRange(Math.max(...warned)).replace(/^.*–/, '')}.${part}` }
    : { warned: false, text: `IMGW nie ostrzegał o oblodzeniu do 450 m.${part}` };
}

export async function loadModel(loc, from, to, model) {
  return omToHours(await src.fetchHistory(loc.lat, loc.lon, from.slice(0, 10), to.slice(0, 10), model));
}

// Pomiary z archiwum dla jednego miejsca (METAR ≤ 80 km, pozostałe ≤ 50 km), każdy z oceną.
export function archiveObs({ lat, lon }, archive, modelHours, from, to, th, alt) {
  const best = new Set(airportsNear({ lat, lon }).filter(a => archive.metars.some(m => m.icaoId === a.icao)).slice(0, 2).map(a => a.icao));
  const snaps = [...archive.snaps, ...archive.metars.filter(m => best.has(m.icaoId)).map(m => ({ metar: [m] }))];
  const byHour = new Map(modelHours.map(h => [hourKey(h.time), h])), seen = new Set(), obs = [];
  for (const sn of snaps) {
    const list = [...src.piotrkowNear(sn, lat, lon), ...src.nearestMetars(sn, lat, lon, 2),
      ...nearestFrom((sn.synop || []).map(src.synopToObs), lat, lon, 1),
      ...src.pickMeteo(sn.meteo || [], lat, lon, 1, Date.parse(sn.t))];
    for (const o of list) {
      if (!o.time || o.dist > (o.source === 'METAR' ? 80 : 50)) continue;
      const lt = warsaw(new Date(o.time));
      if (lt < from || lt >= to) continue;
      const k = o.source + o.station + Date.parse(o.time); if (seen.has(k)) continue; seen.add(k);
      obs.push({ ...o, lt, a: assess(obsWithProfile(o, byHour.get(hourKey(lt))), th, alt) });
    }
  }
  return obs.sort((a, b) => a.lt.localeCompare(b.lt) || a.source.localeCompare(b.source));
}

// Pomiar bez wiatru (np. stacja opadowa) może wykluczyć lot, ale sam nie dowodzi warunków LOTNYCH.
export const rates = o => o.wind10 != null || o.a.level > 0;

// ---------- ocena okresu ----------
// Ciągi kolejnych godzin spełniających warunek; `to` = koniec ostatniej godziny.
export function runs(hours, pred) {
  const out = []; let cur = null;
  for (const h of hours) {
    if (!pred(h)) { cur = null; continue; }
    if (!cur) out.push(cur = { from: h.time, n: 0 });
    cur.n++; cur.to = addHours(h.time, 1);
  }
  return out;
}

const PEAK = { // najgorsza wartość parametru w okresie
  wiatr: ['maks.', x => x.a.wind, 1, 'm/s'], porywy: ['maks.', x => x.a.gust, 1, 'm/s'], opad: ['maks.', x => x.precip, 1, 'mm/h'],
  wilgotność: ['maks.', x => x.hum, 1, '%'], widzialność: ['min.', x => x.vis, -1, 'm'], temperatura: ['min.', x => x.temp, -1, '°C']
};

/**
 * Ocena okresu dla jednego miejsca. Godzina = gorsze z: model, pomiary ≤ 40 km z tej godziny.
 * @returns {{hours, cnt:number[], missing:number, measured:number, differ:number, why:Array<{param,n,peak}>, stations:Array, verdict}}
 */
export function ratePeriod(modelHours, obs, from, to, th, alt) {
  const model = new Map(modelHours.filter(h => h.wind10 != null && h.temp != null).map(h => [hourKey(h.time), h]));
  const near = obs.filter(o => o.dist <= NEAR_KM && rates(o));
  const cnt = [0, 0, 0], why = new Map(), stations = new Map();
  const hours = rangeHours(from, to).map(time => {
    const mh = model.get(hourKey(time)), m = mh ? { ...mh, a: assess(mh, th, alt) } : null;
    const os = near.filter(o => hourKey(o.lt) === hourKey(time));
    const mLevel = m ? m.a.level : null, oLevel = os.length ? Math.max(...os.map(o => o.a.level)) : null;
    const level = m || os.length ? Math.max(mLevel ?? 0, oLevel ?? 0) : null;
    for (const o of os) if (!stations.has(o.station.toLowerCase())) stations.set(o.station.toLowerCase(), { source: o.source, station: o.station, dist: o.dist });
    if (level != null) cnt[level]++;
    if (level > 0) {
      const params = new Map();
      for (const x of [m, ...os]) for (const r of x?.a.reasons || []) if (r.level === level) params.set(r.param, [...(params.get(r.param) || []), x]);
      for (const [p, xs] of params) { const w = why.get(p) || { param: p, n: 0, xs: [], nogo: 0 }; w.n++; w.nogo += level === 2; w.xs.push(...xs); why.set(p, w); }
    }
    return { time, model: m, obs: os, mLevel, oLevel, level };
  });
  const out = {
    hours, cnt, missing: hours.filter(h => h.level == null).length, measured: hours.filter(h => h.oLevel != null).length,
    differ: hours.filter(h => h.mLevel != null && h.oLevel != null && (h.mLevel === 2) !== (h.oLevel === 2)).length,
    stations: [...stations.values()].sort((a, b) => a.dist - b.dist),
    why: [...why.values()].sort((a, b) => b.nogo - a.nogo || b.n - a.n).map(w => ({ param: w.param, n: w.n, peak: peak(w) }))
  };
  return { ...out, verdict: judge(out) }; // miejsce bez pomiarów dostaje ostrożniejszą etykietę
}
function peak({ param, xs }) {
  const p = PEAK[param]; if (!p) return '';
  const v = xs.map(p[1]).filter(x => x != null); if (!v.length) return '';
  const hot = param === 'temperatura' && Math.min(...v) > 20;                     // upał, nie mróz
  const best = p[2] > 0 || hot ? Math.max(...v) : Math.min(...v);
  return `${hot ? 'maks.' : p[0]} ${['%', 'm'].includes(p[3]) ? Math.round(best) : best.toFixed(1)}${p[3] === '%' || p[3] === '°C' ? '' : ' '}${p[3]}`;
}

// Czy odwołanie lotów było uzasadnione pogodą.
export function judge({ hours, cnt, missing, measured }) {
  const n = hours.length - missing;
  if (!n || missing > hours.length / 2) return { key: 'none', label: 'Za mało danych', text: 'Brak danych dla większości godzin.' };
  if (cnt[2] / n >= .5) return { key: 'yes', label: 'Odwołanie uzasadnione', text: `NIELOTNE przez ${cnt[2]} z ${n} h.` };
  if (cnt[0] === n) return missing
    ? { key: 'ask', label: 'Do wyjaśnienia', text: `LOTNE w ${n} h z danymi, dla ${missing} h brak danych.` }
    : { key: 'no', label: measured ? 'Brak podstaw do odwołania' : 'Brak podstaw (tylko model)', text: 'LOTNE przez cały czas.' };
  const best = lv => runs(hours, h => h.level != null && h.level <= lv).sort((a, b) => b.n - a.n)[0];
  const go = best(0), fly = best(1), hm = w => `${w.from.slice(11)}–${w.to.slice(11)} (${w.n} h)`;
  const text = go ? `Najdłuższe okno LOTNE: ${hm(go)}.` : `Bez godzin LOTNYCH, WARUNKOWO: ${hm(fly)}. Decyzja należała do pilota.`;
  return { key: 'ask', label: 'Do wyjaśnienia', text };
}
