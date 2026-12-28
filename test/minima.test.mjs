import assert from 'node:assert/strict';
import { assess } from '../js/assess.js';
import { DEFAULT_THRESHOLDS as TH, DEFAULT_HUBS } from '../js/config.js';
import { cleanHubs, mergeHubs, minimaFor, ownMinima, sameHubs, HUBS } from '../js/sync.js';
import { lane, pastCell, series } from '../js/timeline.js';
const ok = (n, f) => { f(); console.log('ok', n); };
const SHARED = { ...TH, spreadWarn: 0, humWarn: 96, humNogo: 96 }, by = id => DEFAULT_HUBS.find(h => h.id === id);
const wet = { temp: 5, dew: 5, hum: 100, precip: 0, code: 3, vis: 9000, wind10: 2, wind80: 4, wind120: 5, gust10: 4, isDay: 1 };
const hub = (id, u, min) => ({ id, name: id, lat: 51, lon: 19, ...(min ? { min } : {}), ...(u ? { u } : {}) });

ok('Piotrków i cementownia: 100% wilgotności LOTNE, Poznań NIELOTNE', () => {
  for (const id of ['piotrkow', 'warta']) assert.equal(assess(wet, minimaFor(by(id), SHARED), 60).level, 0);
  assert.equal(assess(wet, minimaFor(by('debina'), SHARED), 60).level, 2);
});
ok('kondensacja bez mrozu zostaje jako informacja', () => assert(assess(wet, minimaFor(by('warta'), SHARED), 60).reasons.some(r => r.param === 'kondensacja' && r.level === 0)));
ok('ryzyko oblodzenia NIELOTNE mimo wyłączonej wilgotności', () => {
  const th = minimaFor(by('piotrkow'), SHARED);
  for (const [temp, dew, hum] of [[0, 0, 100], [-3, -3.4, 97], [0.04, -0.4, 97]]) { const a = assess({ ...wet, temp, dew, hum }, th, 60); assert.equal(a.level, 2); assert.equal(a.reasons[0].param, 'oblodzenie'); }
  assert.equal(assess({ ...wet, temp: -3, dew: -8, hum: 69 }, th, 60).reasons.some(r => r.param === 'oblodzenie'), false);
  assert.equal(assess({ ...wet, code: 45 }, th, 60).level, 2); // mgła dalej wyklucza lot
});
ok('wyłączone porywy: liczy się tylko wiatr stały', () => {
  const w = { ...wet, dew: 0, hum: 60, gust10: 25 }, off = { ...TH, gustOn: false };
  assert.equal(assess(w, TH, 60).level, 2); assert.equal(assess(w, off, 60).level, 0); assert(assess(w, off, 60).gust > 20);
  const a = assess({ ...w, wind10: 13 }, off, 60); assert.equal(a.level, 2); assert.deepEqual(a.reasons.filter(r => r.level).map(r => r.param), ['wiatr']);
});
ok('własne minima nadpisują tylko podane pola; {} = same wspólne', () => {
  assert.deepEqual(minimaFor(hub('a', '1', { windNogo: 9 }), SHARED), { ...SHARED, windNogo: 9 });
  assert.deepEqual(minimaFor(undefined, SHARED), SHARED);
  assert.deepEqual(ownMinima({ ...by('warta'), min: {} }), {});
});
ok('synchronizacja minimów obiektu', () => {
  assert.deepEqual(cleanHubs([hub('a', '1', { humOn: false, windNogo: 'x', obce: 1, gustOn: false })])[0].min, { gustOn: false, humOn: false });
  assert.deepEqual(cleanHubs([hub('a', '1', {})])[0].min, {}); assert.equal('min' in cleanHubs([hub('a')])[0], false);
  assert.deepEqual(mergeHubs([hub('a')], [hub('a', '2', { gustOn: false })])[0].min, { gustOn: false });
  assert(!sameHubs([hub('a', '2')], [hub('a', '2', { gustOn: false })]));
  const h = [hub('a', '2', { gustOn: false, windNogo: 9 })]; assert(sameHubs(HUBS.parse(JSON.parse(JSON.stringify(HUBS.dump(h)))), h));
});
ok('oś czasu: bez porywów rysuje wiatr stały i jego minimum', () => {
  assert.deepEqual(series({ ...TH, gustOn: false }), { v: 'wind', m: 'measuredWind', limit: TH.windNogo }); assert.equal(series(TH).v, 'gust');
  const c = pastCell({ time: '2026-12-27T16:00', level: 0, oLevel: 0, obs: [{ station: 'X', wind10: 3, a: { level: 0, wind: 4, gust: 9, reasons: [] } }], model: { isDay: 1, a: { level: 0, wind: 5, gust: 8, reasons: [] } } });
  assert.deepEqual([c.wind, c.measuredWind, c.gust, c.measured], [5, 4, 8, 9]);
  assert.match(lane([c], '2026-12-27T16:40', series({ ...TH, gustOn: false }), 24), /<u style="top:50%">/);
});
