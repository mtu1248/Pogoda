// Prognoza oblodzenia IMGW-PIB dla warstwy 0–450 m nad ziemią. Dane są tylko obrazkiem GIF: ryzyko czytamy z koloru
// w punkcie lokalizacji, a godzinę ważności z napisu pod mapą. Bez DOM (dekodowanie obrazka: decodeGif).
const API = 'https://aviation-api.imgw.pl';
export const ICING_PAGE = 'https://awiacja.imgw.pl/prognozy-numeryczne/oblodzenie';
export const ICING_WARN = 4;            // klasa 4 = 30–40%; od 30% legenda IMGW mówi o oblodzeniu słabym
const SIZE = [800, 618], MAP = [38, 38, 652, 580];   // wymiary obrazka i wnętrze ramki mapy

// Kolory legendy: klasa 0 = 0%, 1 = 0–10%, … 10 = 90–100%, 11 = 100%.
const PALETTE = [[0, 200, 0], [0, 220, 0], [50, 240, 0], [100, 255, 0], [210, 240, 50], [220, 210, 50], [225, 180, 35], [235, 165, 20], [250, 140, 10], [251, 120, 5], [255, 100, 3], [254, 90, 1]];
const COLOR = new Map(PALETTE.map((c, i) => [c.join(), i]));
export const icingRange = c => c <= 0 ? '0%' : c >= 11 ? '100%' : `${(c - 1) * 10}–${c * 10}%`;
export const icingName = c => c < 4 ? 'brak' : c < 6 ? 'słabe' : c < 8 ? 'umiarkowane' : c < 10 ? 'silne' : 'bardzo silne';

// Położenie na mapie: wielomian dopasowany 2026-12-28 do konturu Polski na obrazku (mediana błędu 0,5 piksela, ok. 1 km).
const CX = [346.2716, 50.38367, -11.18582, 0.04883, -1.0286, 0.42255, -0.00244], CY = [344.01178, -5.67604, -69.40817, -0.3161, 0.18666, 0.04936, 0.001];
export function toPixel(lat, lon) {
  const u = lon - 19, v = lat - 52, b = [1, u, v, u * u, u * v, v * v, u * u * v], at = c => b.reduce((s, x, i) => s + x * c[i], 0);
  return [at(CX), at(CY)];
}

const rgb = (im, x, y) => { const k = 4 * (y * im.width + x); return [im.data[k], im.data[k + 1], im.data[k + 2]].join(); };

// Najwyższe ryzyko w promieniu ok. 5 km. Granice i znaczniki zasłaniają kolor, wtedy szukamy trochę dalej.
export function riskAt(im, lat, lon) {
  const [px, py] = toPixel(lat, lon);
  if (px < MAP[0] || py < MAP[1] || px >= MAP[2] || py >= MAP[3]) return null;
  for (const r of [3, 10]) {
    let n = 0, max = -1;
    for (let y = Math.ceil(py - r); y <= py + r; y++) for (let x = Math.ceil(px - r); x <= px + r; x++) {
      if ((x - px) ** 2 + (y - py) ** 2 > r * r || x < MAP[0] || y < MAP[1] || x >= MAP[2] || y >= MAP[3]) continue;
      const c = COLOR.get(rgb(im, x, y)); if (c != null) { n++; if (c > max) max = c; }
    }
    if (n >= 10) return max;
  }
  return null;
}

// ---------- godzina ważności z napisu „Valid: Mon_28-DEC-2026_18_UTC” ----------
// Wzory cyfr: kolumny pikseli (bit 0 = górny wiersz), zapis trzydziestkowoszóstkowy. Odczytane z obrazków IMGW.
const GLYPHS = { 0: ['ds.35q.bv3.6bl.6bl.6bl.bv3.35q.ds', '35q.cn3.9hd.6bl.6bl.9hd.cn3.35q', '35q.cn3.9hd.6bl.6bl.bv3.35q.ds'], 1: ['6bo.6bo.cn2.cn3.6bk.6bk', '6bk.6bo.6bo.cn2.cn3.6bk.6bk'],
  2: ['bv0.1zj.1sd.4u9.3b5.9j5.9kh.9j3.2do', 'c9a.1sd.4u9.3b5.9j5.9kh.9j3.2do', 'bv0.1zj.1sd.39d.9j5.9j5.9j3.bwe', 'c9a.1sd.4u9.3b5.9j5.9kh.9j3.bwe'], 3: ['2do.c9b.8p9.6bl.6dd.6dd.9of.clb.2yo'], 4: ['e8.ow.g0.6r4.6q0.cn2.cn3.6ps.e8'],
  5: ['2go.c9z.8pf.6c3.6c3.6c1.b4x.341.ow'], 6: ['rk.35q.bwv.6ch.6ch.6ch.b4f.32n.lc', '35k.cn2.9j7.6ch.6ch.b4f.32n.lc'], 7: ['f.6.3.bur.cg2.qu.1g.e.7'], 8: ['2yo.cn3.9kv.6dd.6dd.6dd.9kv.cn3.2yo', '68e.cn3.6ep.6dd.6dd.6ep.cn3.68e'],
  9: ['o.by6.c03.6ip.6ip.6ip.byf.35q.e0', '1oe.c1r.875.6ip.6ip.9kx.35r.1ku'] };
const SHAPES = Object.entries(GLYPHS).flatMap(([d, list]) => list.map(s => [d, s.split('.').map(c => parseInt(c, 36))]));
const bits = n => { let c = 0; for (; n; n &= n - 1) c++; return c; };
// Krój drży o piksel zależnie od położenia napisu, więc liczymy tylko piksele dalsze niż o 1 od drugiego znaku.
const fat = g => i => { const v = (g[i - 1] || 0) | (g[i] || 0) | (g[i + 1] || 0); return v | v << 1 | v >> 1; };
const apart = (a, b) => { const A = fat(a), B = fat(b); return Math.min(...[-1, 0, 1].map(s => { let d = 0; for (let i = -2; i <= Math.max(a.length, b.length) + 1; i++) d += bits((a[i] || 0) & ~B(i + s)) + bits((b[i + s] || 0) & ~A(i)); return d; })); };
// Cyfra musi pasować do wzoru i wyraźnie wygrywać z innymi; inaczej null (nie zgadujemy).
export function digit(g) {
  const best = {}; for (const [d, s] of SHAPES) best[d] = Math.min(best[d] ?? 1e9, apart(g, s));
  const order = Object.entries(best).sort((x, y) => x[1] - y[1]), [[d, a]] = order;
  if (a > 1) return null;
  const close = order.filter(x => x[1] < a + 2).map(x => x[0]);
  if (close.length === 1) return d;
  // 5, 6 i 8 różnią się pojedynczymi kreskami: 5 nie ma dolnej lewej, 6 górnej prawej.
  if (!close.every(x => '568'.includes(x))) return null;
  const ink = (cols, rows) => cols.some(c => c & rows);
  return !ink(g.slice(0, 2), 0b110000000) ? '5' : ink(g.slice(Math.ceil(g.length * .6)), 0b110000) ? '8' : '6';
}
export function validTime(im, now = new Date()) {
  if (im.width !== SIZE[0] || im.height !== SIZE[1]) return null;
  const seg = []; let cur = null;
  for (let x = 435; x < 790; x++) {
    let col = 0; for (let y = 0; y < 15; y++) if (rgb(im, x, 594 + y) === '0,0,0') col |= 1 << y;
    if (!col) cur = null; else if (cur) cur.push(col); else seg.push(cur = [col]);
  }
  const dash = seg.map((g, i) => g.length > 4 && g.every(c => c === g[0]) ? i : -1).filter(i => i >= 0);
  if (dash.length !== 2) return null;
  const num = gs => { const s = gs.map(g => g ? digit(g) : null); return s.includes(null) ? null : +s.join(''); };
  const day = num(seg.slice(dash[0] - 2, dash[0])), year = num(seg.slice(dash[1] + 1, dash[1] + 5)), hour = num(seg.slice(dash[1] + 5, dash[1] + 7));
  if (day == null || year == null || hour == null || hour > 23) return null;
  // Miesiąc jest literami, więc bierzemy najbliższy dzisiejszej dacie.
  const t = [-1, 0, 1].map(k => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + k, day, hour))).filter(d => d.getUTCDate() === day)
    .sort((a, b) => Math.abs(a - now) - Math.abs(b - now))[0];
  return t && t.getUTCFullYear() === year && Math.abs(t - now) < 5 * 864e5 ? t : null;
}

// Klatki z jednego przebiegu modelu mają wspólny początek. Godzina odczytana inaczej niż w sąsiednich klatkach odpada.
// Przebieg z przyszłości albo starszy niż 2 doby to błąd odczytu lub stara mapa.
export function series(frames, now = Date.now()) {
  const runs = new Map();
  for (const f of frames) if (f.time) { const k = +f.time - f.i * 36e5; runs.set(k, [...(runs.get(k) || []), f]); }
  const by = new Map();
  for (const [run, list] of [...runs].sort((a, b) => a[0] - b[0])) if (list.length >= 3 && run <= now && now - run < 48 * 36e5) for (const f of list) by.set(+f.time, { ...f, run });
  return [...by.values()].sort((a, b) => a.time - b.time);
}

async function decodeGif(blob) {
  const m = await createImageBitmap(blob), c = document.createElement('canvas'); c.width = m.width; c.height = m.height;
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(m, 0, 0); m.close?.();
  return x.getImageData(0, 0, c.width, c.height);
}
async function get(path) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 20000);
  try { const r = await fetch(API + path, { signal: ctl.signal }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return path.endsWith('.GIF') ? await r.blob() : await r.json(); }
  finally { clearTimeout(t); }
}

// Wszystkie godziny mapy 0–450 m: [{time, run, im}]. Jedno pobranie (ok. 0,6 MB) służy wszystkim lokalizacjom.
export async function fetchIcing() {
  const seq = await get('/image/oblodzenie/seq'), files = seq['0to450mAGL']?.files;
  if (!files || !Array.isArray(seq.times)) throw new Error('zmieniony format danych');
  const got = await Promise.allSettled(seq.times.map(async t => { const im = await decodeGif(await get(files.replace('<time>', t))); return { i: +t, time: validTime(im), im }; }));
  const list = series(got.filter(g => g.status === 'fulfilled').map(g => g.value));
  if (!list.length) throw got.find(g => g.status === 'rejected')?.reason || new Error('nie rozpoznano godzin na mapach');
  return list;
}
