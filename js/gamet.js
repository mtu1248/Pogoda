// GAMET, AIRMET i SIGMET z IMGW-PIB. Tylko informacja, nie wchodzi do oceny: prognoza dotyczy dużego obszaru. Bez DOM.
const API = 'https://aviation-api.imgw.pl/data/last?format=json&params=';
export const GAMET_PAGE = 'https://awiacja.imgw.pl/prognozy-lotnicze/gamet';

// Sektory GAMET: dokładne są linie między sektorami (granice-fir-gamet.geojson IMGW), zewnętrzne boki wychodzą poza Polskę.
const SECTORS = {
  A1: [[14, 52.58], [14.63, 52.58], [16.68, 53.23], [19.13, 52.66], [19.9, 54.43], [19.9, 56], [14, 56]],
  A2: [[14, 52.58], [14.63, 52.58], [16.68, 53.23], [19.13, 52.66], [19.14, 52.01], [19.28, 50.97], [18.4, 50.87], [17.75, 50.3], [17.6, 50.2], [17.6, 48.9], [14, 48.9]],
  A3: [[19.13, 52.66], [19.69, 52.53], [20.66, 52.24], [21.01, 52.25], [21.18, 52.13], [21.23, 51.99], [22.38, 51.93], [23.64, 52.07], [24.3, 52.07], [24.3, 56], [19.9, 56], [19.9, 54.43]],
  A4: [[19.13, 52.66], [19.69, 52.53], [20.66, 52.24], [21.01, 52.25], [21.18, 52.13], [21.23, 51.99], [22.38, 51.93], [23.64, 52.07], [24.3, 52.07], [24.3, 50.72], [24.02, 50.72], [22.08, 50.7], [20.66, 50.98], [19.28, 50.97], [19.14, 52.01]],
  A5: [[19.28, 50.97], [20.66, 50.98], [22.08, 50.7], [24.02, 50.72], [24.3, 50.72], [24.3, 48.9], [17.6, 48.9], [17.6, 50.2], [17.75, 50.3], [18.4, 50.87]]
};
export function sectorAt(lat, lon) {
  for (const [name, r] of Object.entries(SECTORS)) {
    let c = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > lat) !== (r[j][1] > lat) && lon < (r[j][0] - r[i][0]) * (lat - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c;
    if (c) return name;
  }
  return null;
}

// Obszar typu „N OF N54 AND W OF E018”. Odrzucamy tylko wtedy, gdy nie pasuje żaden warunek; reszty (np. MAR, COT) nie rozstrzygamy.
const REGION = /\b([NSEW]) OF ([NE])(\d{2,5})\b/g;
function outside(text, lat, lon) {
  const all = [...text.matchAll(REGION)].map(([, side, axis, d]) => {
    const n = axis === 'N' ? 2 : 3, v = +d.slice(0, n) + (+d.slice(n) || 0) / 60, x = axis === 'N' ? lat : lon;
    return side === 'N' || side === 'E' ? x >= v : x <= v;
  });
  return all.length > 0 && !all.some(Boolean);
}
// Najniższa wysokość zjawiska w metrach n.p.m.; null = nie podano wprost.
function lowest(text) {
  if (/ALL LEVELS|\bSFC\b|\bBLW\b/.test(text)) return 0;
  const m = [...text.matchAll(/\bFL(\d{3})\b(?!\/)|\bFL(\d{3})\/|\b(\d{3,5})(?:\/\d+)?FT\b/g)].map(x => x[3] ? +x[3] : 100 * (x[1] || x[2]));
  return m.length ? Math.min(...m) * .3048 : null;
}

/** Oblodzenie z sekcji I dla miejsca: [{from, to, text, base}] (godziny UTC, base w m n.p.m.); [] = nie prognozuje. */
export function gametIce(message, lat, lon) {
  const lines = String(message || '').split('\n'), start = lines.findIndex(l => /^ICE:/.test(l)); if (start < 0) return [];
  const out = []; let time = null, region = '';
  for (let i = start; i < lines.length && (i === start || /^\s/.test(lines[i])); i++) {
    let t = lines[i].replace(/^ICE:/, '').trim(); if (!t || t === 'NIL') continue;
    const h = /^(\d{2})\/(\d{2})\s+/.exec(t); if (h) { time = [+h[1], +h[2]]; region = ''; t = t.slice(h[0].length); }
    const r = [...t.matchAll(REGION)].map(m => m[0]).join(' '); if (r) region = r;
    if (!outside(region, lat, lon)) out.push({ from: time?.[0] ?? null, to: time?.[1] ?? null, text: t, base: lowest(t) });
  }
  return out;
}

async function get(params) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 15000);
  try { const r = await fetch(API + params, { signal: ctl.signal }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return await r.json(); } finally { clearTimeout(t); }
}
export const fetchGamet = async () => (await get('gamet&count=1'))?.EPWW || {};
// Najnowszy ważny GAMET sektora (nieodwołany i przed końcem ważności).
export const gametFor = (all, sector, now = Date.now()) => (all?.[sector]?.gamets || []).filter(g => g.message && !g.isCanceled && Date.parse(g.validTo) > now).sort((a, b) => Date.parse(b.date) - Date.parse(a.date))[0] || null;

// Ostrzeżenia dla całej Polski. Przy pustej liście IMGW oddaje [], pełnego kształtu nie znamy, więc zbieramy same treści depesz.
export function messages(x, out = new Set()) {
  if (x && typeof x === 'object') { if (typeof x.message === 'string' && !x.isCanceled) out.add(x.message.trim()); for (const v of Object.values(x)) messages(v, out); }
  return [...out];
}
export const fetchWarnings = async () => (await Promise.all(['new_airmet', 'new_sigmet'].map(get))).flatMap(x => messages(x));
