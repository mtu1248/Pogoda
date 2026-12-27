// Okna lotne i decyzja, o czym powiadomić. Czyste funkcje (bez DOM i sieci), używane przez collector/notify.mjs.
// Czasy to napisy "RRRR-MM-DDTHH:mm" w czasie polskim, więc porównuje się je jak tekst.
import { assess } from './assess.js';

const TZ = 'Europe/Warsaw';
const parts = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
export const localTime = d => parts.format(d).replace(' ', 'T');
const hourOf = s => s.slice(0, 13) + ':00';
const plus = (s, h) => new Date(Date.parse(s + ':00Z') + h * 3600e3).toISOString().slice(0, 16);
const diff = (a, b) => (Date.parse(b + ':00Z') - Date.parse(a + ':00Z')) / 3600e3;

export const DEFAULT_PUSH = { min: 3, lead: 12, quiet: true, quietFrom: 22, quietTo: 6, alt: 60, model: 'best_match', off: [] };
const int = (v, lo, hi, d) => Number.isInteger(v) && v >= lo && v <= hi ? v : d;
export function cleanPush(c) {
  const d = DEFAULT_PUSH;
  return {
    min: int(c?.min, 1, 24, d.min), lead: int(c?.lead, 1, 48, d.lead), quiet: typeof c?.quiet === 'boolean' ? c.quiet : d.quiet,
    quietFrom: int(c?.quietFrom, 0, 23, d.quietFrom), quietTo: int(c?.quietTo, 0, 23, d.quietTo), alt: int(c?.alt, 10, 120, d.alt),
    model: typeof c?.model === 'string' && /^[a-z0-9_]{1,40}$/.test(c.model) ? c.model : d.model,
    off: (Array.isArray(c?.off) ? c.off : []).filter(x => /^[\w-]{1,40}$/.test(x))
  };
}
export function isQuiet(c, now) {
  if (!c.quiet || c.quietFrom === c.quietTo) return false;
  const h = +now.slice(11, 13);
  return c.quietFrom < c.quietTo ? h >= c.quietFrom && h < c.quietTo : h >= c.quietFrom || h < c.quietTo;
}

// Godziny od bieżącej z oceną. Bieżąca = najgorsza z modelu i świeżych pomiarów (≤ 40 km, ≤ 90 min), tak jak werdykt „Teraz”.
export function rateHours(hours, obs, th, alt, nowMs) {
  const now = hourOf(localTime(nowMs));
  const list = hours.filter(h => h.time >= now), gap = list.findIndex(h => h.temp == null || h.wind10 == null);
  // Godzina bez danych modelu to nie LOTNE: traktujemy ją jak koniec prognozy.
  return (gap < 0 ? list : list.slice(0, gap)).map(h => {
    const a = [assess(h, th, alt)];
    if (h.time === now) for (const o of obs) {
      if (!(o.dist <= 40) || !o.time || Math.abs(nowMs - Date.parse(o.time)) >= 90 * 60000) continue;
      const k = o.wind10 != null && h.wind10 > 0.3 ? o.wind10 / h.wind10 : null;
      a.push(assess(k == null ? o : { ...o, wind80: h.wind80 * k, wind120: h.wind120 * k }, th, alt));
    }
    const level = Math.max(...a.map(x => x.level));
    return { time: h.time, level, why: level ? [...new Set(a.flatMap(x => x.reasons.filter(r => r.level === level).map(r => r.param)))] : [] };
  });
}

// to = koniec (bez tej godziny); open = okno sięga końca prognozy.
export function findWindows(rated) {
  const out = []; let w = null;
  rated.forEach((h, i) => {
    if (h.level) { w = null; return; }
    if (!w) out.push(w = { from: h.time, n: 0 });
    w.n++; w.to = rated[i + 1]?.time || plus(h.time, 1); w.open = i === rated.length - 1;
  });
  return out;
}

/**
 * Co powiedzieć o jednej lokalizacji.
 * @param prev  zapamiętany stan: { from, to, open } = ostatnio ogłoszone okno, gone = odwołane, at = kiedy (ms), miss = ile sprawdzeń z rzędu widać pogorszenie
 * @returns {{state: object|null, event: null|{type:'new'|'change'|'gone', from?, to?, open?, old?, why?, level?}}}
 */
export function decideWindow(prev, rated, conf, nowMs) {
  const none = state => ({ state, event: null });
  if (!rated.length) return none(prev || null);
  const now = hourOf(localTime(nowMs)), quiet = isQuiet(conf, localTime(nowMs)), wins = findWindows(rated);
  const told = w => ({ from: w.from, to: w.to, open: w.open, at: nowMs });
  let s = prev && prev.to > now ? prev : null;
  if (s?.gone && nowMs - s.at >= 2 * 3600e3) s = null;           // po odwołaniu 2 h spokoju, żeby prognoza „na granicy” nie migała
  if (s?.gone) return none(s);
  if (!s) {
    const w = wins.find(x => x.n >= conf.min && x.from <= localTime(nowMs + conf.lead * 3600e3));
    return !w || quiet ? none(null) : { state: told(w), event: { type: 'new', ...told(w) } };
  }
  const start = s.from > now ? s.from : now;
  const w = wins.filter(x => x.from < s.to && x.to > start).sort((a, b) => b.n - a.n)[0];
  const moved = w && (Math.abs(diff(start, w.from)) >= 2 || diff(w.to, s.to) >= 2);
  if (w && !moved) { const { miss, ...rest } = s; return none(rest); }
  // Zmianę potwierdza drugie sprawdzenie z rzędu; w ciszy nocnej czeka do rana.
  const miss = (s.miss || 0) + 1;
  if (miss < 2 || quiet) return none({ ...s, miss });
  const old = { from: s.from, to: s.to, open: s.open };
  if (w) return { state: told(w), event: { type: 'change', ...told(w), old } };
  const bad = rated.filter(h => h.time >= start && h.time < s.to && h.level), level = Math.max(1, ...bad.map(h => h.level));
  const cnt = {}; for (const h of bad) if (h.level === level) for (const p of h.why) cnt[p] = (cnt[p] || 0) + 1;
  return { state: { ...old, gone: true, at: nowMs }, event: { type: 'gone', old, level, why: Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a]).slice(0, 3) } };
}

const DOW = ['nd', 'pn', 'wt', 'śr', 'czw', 'pt', 'sob'];
const dayName = (s, now) => {
  const n = diff(now.slice(0, 10) + 'T00:00', s.slice(0, 10) + 'T00:00') / 24;
  return n === 0 ? 'dziś' : n === 1 ? 'jutro' : `${DOW[new Date(s.slice(0, 10) + 'T12:00Z').getUTCDay()]} ${s.slice(8, 10)}.${s.slice(5, 7)}`;
};
export function spanText(w, nowMs) {
  const now = hourOf(localTime(nowMs)), hh = s => s.slice(11, 16), end = w.to;
  if (w.from <= now) return `teraz, ${w.open ? 'co najmniej ' : ''}do ${end.slice(0, 10) === now.slice(0, 10) ? '' : dayName(end, now) + ' '}${hh(end)}`;
  const same = end.slice(0, 10) === w.from.slice(0, 10) || end === plus(w.from.slice(0, 10) + 'T00:00', 24);
  if (w.open) return `${dayName(w.from, now)} od ${hh(w.from)}, co najmniej do ${dayName(end, now)} ${hh(end)}`;
  return `${dayName(w.from, now)} ${hh(w.from)}${same ? '–' : ` – ${dayName(end, now)} `}${hh(end)}`;
}
export function eventText(name, e, nowMs) {
  if (e.type === 'new') return `${name}: LOTNE ${spanText(e, nowMs)}`;
  if (e.type === 'change') return `${name}: zmiana, LOTNE ${spanText(e, nowMs)}`;
  return `${name}: okno odwołane (było ${spanText(e.old, nowMs)}). ${e.level === 2 ? 'NIELOTNE' : 'WARUNKOWO'}${e.why.length ? ': ' + e.why.join(', ') : ''}`;
}
export function message(list) {
  const title = list.every(x => x.type === 'new') ? (list.length > 1 ? 'Okna lotne' : 'Okno lotne')
    : list.every(x => x.type === 'gone') ? 'Okno lotne odwołane' : 'Zmiany okien lotnych';
  return { title, body: list.map(x => x.text).join('\n') };
}
