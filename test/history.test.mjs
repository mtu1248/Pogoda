import assert from 'node:assert/strict';
import { rangeHours, utcDays, recentNights, runs, ratePeriod, archiveObs, warsaw } from '../js/history.js';
import { DEFAULT_THRESHOLDS as TH } from '../js/config.js';
const ok = (n, f) => { f(); console.log('ok', n); };
const F = '2026-12-26T20:00', T = '2026-12-27T06:00', POZ = { lat: 52.372, lon: 16.93 };
const calm = { temp: 8, dew: 2, hum: 60, precip: 0, code: 1, vis: 20000, wind10: 2, wind80: 4, wind120: 5, gust10: 4, isDay: 0 };
const night = (bad = {}) => rangeHours(F, T).map((time, i) => ({ ...calm, time, ...(bad[i] || {}) }));
const all = (o, n = 10) => Object.fromEntries(Array.from({ length: n }, (_, i) => [i, o]));
const metar = (hm, day, raw, k) => ({ icaoId: 'EPPO', obsTime: Date.parse(`2026-12-${day}T${hm}:00Z`) / 1000, temp: 8, dewp: 2, wspd: 4, wdir: 200, rawOb: raw, ...k });

ok('noc 20–06 to 10 godzin, koniec wyłączony', () => { const h = rangeHours(F, T); assert.equal(h.length, 10); assert.equal(h[0], F); assert.equal(h.at(-1), '2026-12-27T05:00'); });
ok('dni archiwum w UTC', () => { assert.deepEqual(utcDays(F, T), ['2026-12-26', '2026-12-27']); assert.deepEqual(utcDays('2026-07-02T01:00', '2026-07-02T05:00'), ['2026-07-01', '2026-07-02']); });
ok('ostatnie noce i dyżur dzienny', () => {
  assert.deepEqual(recentNights('2026-12-28T09:00', '20:00', '06:00', 2), [{ from: '2026-12-27T20:00', to: '2026-12-28T06:00' }, { from: F, to: T }]);
  assert.deepEqual(recentNights('2026-12-28T09:00', '08:00', '16:00', 1), [{ from: '2026-12-28T08:00', to: '2026-12-28T16:00' }]);
});
ok('ciągi godzin', () => assert.deepEqual(runs(night({ 3: { x: 1 } }), h => !h.x).map(r => [r.from.slice(11), r.to.slice(11), r.n]), [['20:00', '23:00', 3], ['00:00', '06:00', 6]]));
ok('spokojna noc = brak podstaw, tylko model', () => { const r = ratePeriod(night(), [], F, T, TH, 60); assert.equal(r.verdict.key, 'no'); assert.equal(r.measured, 0); });
ok('połowa NIELOTNA = uzasadnione, z przyczyną', () => { const r = ratePeriod(night(all({ gust10: 18 }, 5)), [], F, T, TH, 60); assert.equal(r.verdict.key, 'yes'); assert.equal(r.why[0].param, 'porywy'); assert.equal(r.why[0].n, 5); assert.match(r.why[0].peak, /^maks\. /); });
ok('mniej niż połowa = do wyjaśnienia z oknem', () => { const r = ratePeriod(night(all({ code: 95 }, 4)), [], F, T, TH, 60); assert.equal(r.verdict.key, 'ask'); assert.match(r.verdict.text, /00:00–06:00 \(6 h\)/); });
ok('samo WARUNKOWO = do wyjaśnienia', () => assert.match(ratePeriod(night(all({ vis: 2000 })), [], F, T, TH, 60).verdict.text, /WARUNKOWO: 20:00–06:00/));
ok('puste godziny modelu to brak danych, nie LOTNE', () => { const r = ratePeriod(night(all({ temp: null, wind10: null })), [], F, T, TH, 60); assert.equal(r.verdict.key, 'none'); assert.deepEqual(r.cnt, [0, 0, 0]); });
ok('pomiar zmienia ocenę godziny i jest widoczny', () => {
  const fog = 'EPPO 262100Z 20004KT 0300 FG OVC001 08/08 Q1015';
  const archive = { snaps: [], metars: [metar('21:00', 26, fog, { dewp: 8 }), metar('21:30', 26, 'EPPO 262130Z 20004KT 9999 08/02 Q1015'), metar('18:30', 26, fog)] };
  const obs = archiveObs(POZ, archive, night(), F, T, TH, 60);
  assert.deepEqual(obs.map(o => o.lt.slice(11)), ['22:00', '22:30']);
  const r = ratePeriod(night(), obs, F, T, TH, 60);
  assert.equal(r.measured, 1); assert.equal(r.hours[2].level, 2); assert.equal(r.differ, 1); assert.equal(r.stations[0].station, 'EPPO');
});
ok('stacja dalej niż 40 km nie wchodzi do oceny', () => {
  const o = { source: 'METAR', station: 'X', dist: 60, wind10: 20, lt: '2026-12-26T21:00', a: { level: 2, reasons: [] } };
  assert.equal(ratePeriod(night(), [o], F, T, TH, 60).verdict.key, 'no');
});
ok('czas polski', () => assert.equal(warsaw(new Date('2026-12-26T23:30:00Z')), '2026-12-27T00:30'));
