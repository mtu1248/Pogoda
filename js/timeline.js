// Oś czasu wszystkich lokalizacji: przeszłość z pomiarów, „teraz” na lewo od środka, dalej prognoza. Zwraca HTML, nie pobiera danych.
import { addHours, hourKey, runs } from './history.js';
import { LEVEL_NAME } from './assess.js';

export const BACK = 12, AHEAD = 18, SPAN = BACK + AHEAD;   // „teraz” wypada na ok. 40% szerokości
const SIGN = ['✓', '!', '✕'], pct = i => +(100 * i / SPAN).toFixed(3);

// Godzina w jednym kształcie dla przeszłości i prognozy.
const params = (list, level) => [...new Set(list.filter(r => r.level === level).map(r => r.param))];
export function pastCell(h) {
  const xs = [h.model, ...h.obs].filter(Boolean), all = xs.flatMap(x => x.a.reasons), seen = h.obs.filter(o => o.wind10 != null), max = k => seen.length ? Math.max(...seen.map(o => o.a[k])) : null;
  const worst = h.obs.find(o => o.a.level === h.oLevel);
  return { time: h.time, level: h.level, params: h.level ? params(all, h.level) : [], gust: h.model?.a.gust ?? null, measured: max('gust'), wind: h.model?.a.wind ?? null, measuredWind: max('wind'),
    night: h.model?.isDay === 0, from: h.oLevel == null ? 'model' : `model i pomiary (${[...new Set(h.obs.map(o => o.station))].join(', ')})`,
    text: [...new Set([h.model, worst].filter(Boolean).flatMap(x => x.a.reasons.filter(r => r.level === h.level && r.level > 0).map(r => r.text)))] };
}
export const futureCell = (h, why) => {
  const rs = (why || h.a.reasons).filter(r => r.level === h.level && r.level > 0);
  return { time: h.time, level: h.level, params: params(rs, h.level), gust: h.a.gust, measured: null, wind: h.a.wind, measuredWind: null, night: h.isDay === 0, from: why ? 'model i świeże pomiary' : 'prognoza', text: [...new Set(rs.map(r => r.text))] };
};

// Kolejne godziny o tej samej ocenie jako jeden odcinek; przeszłość i przyszłość osobno.
export function segments(cells) {
  const out = [];
  cells.forEach((c, i) => {
    const last = out.at(-1), past = i < BACK;
    if (last && last.level === c.level && last.past === past) { last.n++; last.cells.push(c); } else out.push({ i, n: 1, level: c.level, past, cells: [c] });
  });
  return out.map(({ cells: cs, ...s }) => {
    const n = new Map(); for (const c of cs) for (const p of c.params) n.set(p, (n.get(p) || 0) + 1);
    const top = [...n].sort((a, b) => b[1] - a[1])[0]?.[0];
    return { ...s, label: s.level == null ? 'brak danych' : s.level ? top || LEVEL_NAME[s.level] : `LOTNE ${s.n} h` };
  });
}

// Najbliższe okno LOTNE z godzin od teraz.
export function nextWindow(hours, now) {
  const w = runs(hours, h => h.level === 0)[0];
  if (!w) return { big: 'Brak okna', sub: 'przez najbliższe 72 h' };
  const at = s => (s.slice(0, 10) === now.slice(0, 10) ? '' : s.slice(0, 10) === addHours(now, 24).slice(0, 10) ? 'jutro ' : `${s.slice(8, 10)}.${s.slice(5, 7)} `) + s.slice(11, 16);
  if (w.n === hours.length) return { big: 'LOTNE', sub: 'przez całe 72 h', go: true };
  if (w.from === hours[0].time) return { big: `LOTNE do ${at(w.to)}`, sub: `jeszcze ok. ${w.n} h`, go: true };
  const wait = Math.round((Date.parse(w.from + 'Z') - Date.parse(now + 'Z')) / 60000);
  return { big: `Okno od ${at(w.from)}`, sub: `za ${wait < 60 ? `${wait} min` : `${Math.floor(wait / 60)} h${wait % 60 ? ` ${wait % 60} min` : ''}`}, do ${at(w.to)} (${w.n} h)` };
}

export function axis(cells, now, dayLabel) {
  const t = pct(BACK + +now.slice(14, 16) / 60);
  return `<div class="tl-ax">${cells.map((c, i) => {
    const h = +c.time.slice(11, 13); if (h % 3) return '';
    const near = Math.abs(pct(i) - t);
    return `<span class="${h % 6 ? 'x3 ' : ''}${near < 5 ? 'hid ' : near < 13 ? 'hidm ' : ''}${h ? '' : 'mid'}" style="left:${pct(i)}%">${h ? String(h).padStart(2, '0') : dayLabel(c.time)}</span>`;
  }).join('')}<b class="tl-now" style="left:${t}%">${now.slice(11, 16)}</b></div>`;
}

// Co pokazuje wykres obiektu i do którego minimum się odnosi.
export const series = th => th.gustOn === false ? { v: 'wind', m: 'measuredWind', limit: th.windNogo } : { v: 'gust', m: 'measured', limit: th.gustNogo };

// Jedna lokalizacja: porywy (albo wiatr stały) z minimum NIELOTNE, kropki pomiarów i pasek oceny.
export function lane(cells, now, { v, m, limit }, max) {
  const y = x => +(100 - 100 * Math.min(x, max) / max).toFixed(2);
  const pts = cells.map((c, i) => c[v] == null ? null : [i + .5, y(c[v])]).filter(Boolean);
  const line = pts.map(p => p.join(',')).join(' ');
  const nights = segments(cells.map(c => ({ level: c.night ? 1 : 0, params: [] }))).filter(s => s.level);
  return `<div class="tl-bg">${nights.map(s => `<i style="left:${pct(s.i)}%;width:${pct(s.n)}%"></i>`).join('')}</div>
    <div class="tl-g"><svg viewBox="0 0 ${SPAN} 100" preserveAspectRatio="none" aria-hidden="true">${pts.length ? `<polygon points="${pts[0][0]},100 ${line} ${pts.at(-1)[0]},100"/><polyline points="${line}"/>` : ''}</svg>
      <u style="top:${y(limit)}%"></u>${cells.map((c, i) => c[m] == null ? '' : `<em style="left:${pct(i + .5)}%;top:${y(c[m])}%"></em>`).join('')}</div>
    <div class="tl-s">${segments(cells).map(s => `<span class="s${s.level ?? 'x'}${s.past ? ' past' : ''}" style="left:${pct(s.i)}%;width:${pct(s.n)}%"><b>${SIGN[s.level] ?? '–'}<i> ${s.label}</i></b></span>`).join('')}</div>
    <div class="tl-line" style="left:${pct(BACK + +now.slice(14, 16) / 60)}%"></div><div class="tl-cur hidden"></div>`;
}

// 30 godzin od „teraz − 12 h”; brakujące godziny zostają puste.
export function window30(now, cells) {
  const by = new Map(cells.map(c => [hourKey(c.time), c])), start = addHours(hourKey(now) + ':00', -BACK);
  return Array.from({ length: SPAN }, (_, i) => { const time = addHours(start, i); return by.get(hourKey(time)) || { time, level: null, params: [], gust: null, measured: null, wind: null, measuredWind: null, night: false, from: '', text: [] }; });
}

// Etykieta odcinka znika, gdy się nie mieści: najpierw słowo, potem znak.
export function fitLabels(root) {
  const list = [...root.querySelectorAll('.tl-s span')];
  list.forEach(s => s.className = s.className.replace(/ (short|none)/g, ''));
  const wide = list.map(s => [s, s.clientWidth, s.firstElementChild.scrollWidth]);
  for (const [s, w, need] of wide) if (w && need + 8 > w) s.classList.add(w < 13 ? 'none' : 'short');
}
