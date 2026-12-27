import assert from 'node:assert/strict';
import { BACK, SPAN, segments, nextWindow, window30, pastCell } from '../js/timeline.js';
const ok = (n, f) => { f(); console.log('ok', n); };
const now = '2026-12-27T16:40', cell = (time, level, params = []) => ({ time, level, params, text: [] });
ok('okno 30 h, „teraz” na lewo od środka, luki bez danych', () => {
  const w = window30(now, [cell('2026-12-27T16:00', 0)]);
  assert.equal(w.length, SPAN); assert.equal(w[0].time, '2026-12-27T04:00'); assert.equal(w[BACK].level, 0); assert.equal(w[BACK - 1].level, null); assert(BACK / SPAN > .35 && BACK / SPAN < .5);
});
ok('odcinki: podział na „teraz”, etykieta = najczęstsza przyczyna', () => {
  const s = segments(window30(now, Array.from({ length: 30 }, (_, i) => cell(new Date(Date.parse('2026-12-27T04:00Z') + i * 36e5).toISOString().slice(0, 16), i < 20 ? 0 : 2, i < 20 ? [] : i > 22 ? ['mgła', 'porywy'] : ['porywy']))));
  assert.deepEqual(s.map(x => [x.i, x.n, x.level, x.label]), [[0, 12, 0, 'LOTNE 12 h'], [12, 8, 0, 'LOTNE 8 h'], [20, 10, 2, 'porywy']]);
});
const hrs = lv => lv.map((level, i) => ({ time: new Date(Date.parse('2026-12-27T16:00Z') + i * 36e5).toISOString().slice(0, 16), level }));
ok('najbliższe okno', () => {
  assert.deepEqual(nextWindow(hrs([2, 0, 0, 1]), now), { big: 'Okno od 17:00', sub: 'za 20 min, do 19:00 (2 h)' });
  assert.equal(nextWindow(hrs([0, 0, 0, 0, 0, 0, 0, 0, 0, 2]), now).big, 'LOTNE do jutro 01:00');
  assert.equal(nextWindow(hrs([2, 2]), now).big, 'Brak okna'); assert.equal(nextWindow(hrs([0, 0]), now).sub, 'przez całe 72 h');
});
ok('godzina miniona: przyczyna i poryw z pomiaru', () => {
  const o = { station: 'EPPO', wind10: 9, a: { level: 2, gust: 17, reasons: [{ level: 2, param: 'porywy', text: 'porywy 17' }] } };
  const c = pastCell({ time: now, level: 2, oLevel: 2, mLevel: 0, obs: [o], model: { isDay: 0, a: { level: 0, gust: 8, reasons: [] } } });
  assert.deepEqual([c.params, c.gust, c.measured, c.night, c.text], [['porywy'], 8, 17, true, ['porywy 17']]);
});
