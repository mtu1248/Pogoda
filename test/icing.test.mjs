import assert from 'node:assert/strict';
import { ICING_WARN, digit, icingRange, riskAt, series, toPixel, validTime } from '../js/icing.js';
import { gametFor, gametIce, messages, sectorAt } from '../js/gamet.js';
import { assess } from '../js/assess.js';
import { DEFAULT_THRESHOLDS as TH, DEFAULT_HUBS } from '../js/config.js';
const ok = (n, f) => { f(); console.log('ok', n); };
const image = (rgb = [0, 200, 0]) => { const im = { width: 800, height: 618, data: new Uint8ClampedArray(800 * 618 * 4) }; for (let i = 0; i < im.data.length; i += 4) im.data.set([...rgb, 255], i); return im; };
const dot = (im, x, y, c) => im.data.set(c, 4 * (y * 800 + x));
const G = { 0: '35q.cn3.9hd.6bl.6bl.bv3.35q.ds', 1: '6bo.6bo.cn2.cn3.6bk.6bk', 2: 'bv0.1zj.1sd.39d.9j5.9j5.9j3.bwe', 6: '35k.cn2.9j7.6ch.6ch.b4f.32n.lc', 8: '68e.cn3.6ep.6dd.6dd.6ep.cn3.68e', '-': '3k.3k.3k.3k.3k.3k', x: '5.5.7' };
function stamp(text) { const im = image([255, 255, 255]); let x = 440; for (const ch of text) { for (const c of G[ch].split('.')) { const v = parseInt(c, 36); for (let b = 0; b < 15; b++) if (v >> b & 1) dot(im, x, 594 + b, [0, 0, 0]); x++; } x += 3; } return im; }
const now = new Date('2026-12-28T18:40Z');
ok('godzina ważności z napisu', () => {
  assert.equal(validTime(stamp('xxx28-xxx-202618xxx'), now).toISOString(), '2026-12-28T18:00:00.000Z');
  assert.equal(validTime(stamp('xxx28-xxx-201618xxx'), now), null); assert.equal(validTime(stamp('xxx2x-xxx-202618xxx'), now), null); assert.equal(validTime(image(), now), null);
  assert.equal(digit([1, 1, 1, 1]), null);
});
// Krój drży o piksel; 6 i 8 to najtrudniejsza para.
ok('cyfry w innym kroju', () => {
  const V = { 5: '2go.c9z.8pf.6c3.6c3.6c1.b4x.341.ow', 0: 'ds.35q.bv3.6bl.6bl.6bl.bv3.35q.ds', 2: 'c9a.1sd.4u9.3b5.9j5.9kh.9j3.2do', 6: 'rk.35q.bwv.6ch.6ch.6ch.b4f.32n.lc', 8: '2yo.cn3.9kv.6dd.6dd.6dd.9kv.cn3.2yo', 9: '1oe.c1r.875.6ip.6ip.9kx.35r.1ku' };
  for (const [d, s] of Object.entries(V)) { const g = s.split('.').map(c => parseInt(c, 36)); assert.equal(digit(g), d); }
});
ok('kolor -> ryzyko, znacznik nie zasłania, poza mapą brak', () => {
  const { lat, lon } = DEFAULT_HUBS[1], [x, y] = toPixel(lat, lon).map(Math.round), im = image();
  assert.equal(riskAt(im, lat, lon), 0); dot(im, x + 2, y, [220, 210, 50]); assert.equal(riskAt(im, lat, lon), 5); assert.equal(icingRange(5), '40–50%');
  for (let a = -5; a <= 5; a++) for (let b = -5; b <= 5; b++) dot(im, x + a, y + b, [250, 60, 60]); dot(im, x + 8, y, [250, 140, 10]); assert.equal(riskAt(im, lat, lon), 8);
  assert.equal(riskAt(im, 40, 0), null);
});
ok('klatki z różnych przebiegów i błędna godzina', () => {
  const t = h => new Date(Date.UTC(2026, 11, 28, h)), f = (i, h) => ({ i, time: t(h) });
  const s = series([f(0, 12), f(1, 13), f(2, 14), f(3, 20), { i: 4, time: null }, f(5, 11), f(6, 12), f(7, 13)], +now);
  assert.deepEqual(series([f(0, 20), f(1, 21), f(2, 22)], +now), [], 'przebieg z przyszłości');
  assert.deepEqual(s.map(x => [x.time.getUTCHours(), x.i]), [[11, 5], [12, 0], [13, 1], [14, 2]]);
});
ok('w ocenie najwyżej WARUNKOWO', () => {
  const w = { temp: 2, dew: -4, hum: 60, precip: 0, vis: 20000, wind10: 2, wind80: 3, wind120: 3, gust10: 3, code: 1 };
  assert.equal(assess({ ...w, icing: ICING_WARN - 1 }, TH, 60).level, 0); assert.equal(assess({ ...w, icing: null }, TH, 60).level, 0);
  assert.equal(assess({ ...w, icing: 11 }, { ...TH, icingOn: false }, 60).level, 0, 'model poprzedni');
  const a = assess({ ...w, icing: 11 }, TH, 60); assert.equal(a.level, 1); assert.equal(a.reasons[0].param, 'oblodzenie');
});
// Prawdziwe depesze z 2026-12-28 15:00 UTC (skrócone).
const A2 = 'SECN I\nICE:      16/22 N OF N52 MOD LCA SEV ABV FL030\n          16/22 S OF N52 MOD LCA SEV ABV FL040\nTURB:     16/22 LCA MOD ALL LEVELS';
const A4 = 'ICE:      16/18 W OF E022 MOD LCA SEV ABV FL030\n          16/18 E OF E022 MOD LCA SEV FL020/070 AND LCA MOD ABV FL080\n          18/22 W OF E021 LCA MOD ABV FL030\n          18/22 E OF E021 MOD LCA SEV ABV FL030\nTURB:     16/22';
const A1 = 'ICE:      16/22 N OF N54 AND W OF E018 LCA MOD FL020/080\n                S OF N54 AND E OF E018 MOD ABV FL030\nTURB:';
const m = x => x.map(i => [i.from, i.to, Math.round(i.base / 10) * 10]);
ok('GAMET: sektor, obszar i najniższa wysokość', () => {
  assert.deepEqual(DEFAULT_HUBS.map(h => sectorAt(h.lat, h.lon)), ['A2', 'A2', 'A4']); assert.equal(sectorAt(40, 0), null);
  assert.deepEqual([[52.23, 21.01], [54.35, 18.65], [50.06, 19.94], [51.25, 22.57], [53.13, 23.16], [51.1, 17.03]].map(p => sectorAt(...p)), ['A4', 'A1', 'A5', 'A4', 'A3', 'A2']);
  assert.deepEqual(m(gametIce(A2, 52.37, 16.93)), [[16, 22, 910]]); assert.deepEqual(m(gametIce(A2, 51.11, 18.86)), [[16, 22, 1220]]);
  assert.deepEqual(m(gametIce(A4, 51.4, 19.7)), [[16, 18, 910], [18, 22, 910]]); assert.deepEqual(m(gametIce(A4, 51.2, 22.5)), [[16, 18, 610], [18, 22, 910]]);
  assert.equal(gametIce(A1, 53, 17).length, 2, 'warunki łączone: w razie wątpliwości zostaje');
  assert.deepEqual(gametIce('ICE:      NIL\nTURB: X', 52, 19), []); assert.equal(gametIce('ICE: 16/22 LCA MOD SFC/FL040', 52, 19)[0].base, 0); assert.equal(gametIce('ICE: 16/22 LCA MOD', 52, 19)[0].base, null);
});
ok('ważny GAMET i treści ostrzeżeń', () => {
  const g = { message: 'x', date: '2026-12-28T15:00Z', validTo: '2026-12-28T22:00Z' };
  assert.equal(gametFor({ A2: { gamets: [g] } }, 'A2', +now), g); assert.equal(gametFor({ A2: { gamets: [{ ...g, isCanceled: true }] } }, 'A2', +now), null); assert.equal(gametFor({ A2: { gamets: [g] } }, 'A2', Date.parse('2026-12-28T23:00Z')), null);
  assert.deepEqual(messages([]), []); assert.deepEqual(messages({ a: [{ message: 'M1 ' }, { message: 'M1' }], b: { message: 'M2' } }), ['M1', 'M2']);
});
