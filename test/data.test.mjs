import assert from 'node:assert/strict';
import { parsePiotrkow, metarTime } from '../collector/piotrkow.mjs';
import { piotrkowToObs, piotrkowNear, meteoToObs } from '../js/sources.js';
import { spreadState, assess } from '../js/assess.js';
import { cleanThresholds, decide } from '../js/sync.js';
import { DEFAULT_THRESHOLDS as TH } from '../js/config.js';
const ok = (n, f) => { f(); console.log('ok', n); };
const now = new Date('2026-12-27T12:19:40Z');
const cell = v => `<td class="EraseOnTimeout">\r\n${v}\r\n\r\n </td>`;
const page = ({ t = '05°C', d = '05°C', inst = '07kt', raw = 'METEO EPPT 271200Z AUTO 24006KT //// // ////// 05/05 Q1015 =' } = {}) => `<script src="/x.js"></script>
<table id="Table_Wind"><tr><td class="Caption">Inst</td>${cell('244°')}${cell(inst)}</tr><tr><td class="Caption">2AVG</td>${cell('240°')}${cell('05kt')}</tr><tr><td class="Caption">10AVG</td>${cell('234°')}${cell('06kt')}</tr></table>
<table><tr><td width="65%">Temperatura</td>${cell(t)}</tr><tr><td>Temp. pkt rosy</td>${cell(d)}</tr></table>
<table><tr><td>QFE</td>${cell('990hPa')}</tr><tr><td>QNH</td>${cell('1015hPa')}</tr></table><table><tr>${cell(raw)}</tr></table>`;
ok('Piotrków: odczyt strony', () => {
  const p = parsePiotrkow(page(), now);
  assert.deepEqual([p.temp, p.dew, p.qfe, p.qnh, p.avg10.kt, p.avg10.dir, p.inst.kt, p.metarT], [5, 5, 990, 1015, 6, 234, 7, '2026-12-27T12:00:00.000Z']);
  const o = piotrkowToObs(p);
  assert(Math.abs(o.wind10 - 3.087) < .01); assert.equal(o.gust10, null); assert.equal(o.vis, null); assert.equal(o.code, null); assert.equal(o.time, now.toISOString());
});
ok('Piotrków: mróz (- i M)', () => { const p = parsePiotrkow(page({ t: '-03°C', d: 'M04°C' }), now); assert.deepEqual([p.temp, p.dew], [-3, -4]); });
ok('Piotrków: poryw z wiatru chwilowego i z depeszy', () => {
  assert(piotrkowToObs(parsePiotrkow(page({ inst: '15kt' }), now)).gust10 > 7);
  assert(piotrkowToObs(parsePiotrkow(page({ raw: 'METEO EPPT 271200Z AUTO 24012G25KT //// // ////// 05/05 Q1015 =' }), now)).gust10 > 12);
});
ok('Piotrków: pusta strona = błąd, stara migawka = brak', () => {
  assert.throws(() => parsePiotrkow('Aviomet MetNet', now)); assert.equal(piotrkowToObs({ t: 'x', text: 'Aviomet MetNet' }), null); assert.equal(piotrkowToObs({ error: 'x' }), null);
});
ok('Piotrków: stojąca stacja ma czas depeszy', () => assert.equal(piotrkowToObs(parsePiotrkow(page(), new Date('2026-12-27T16:00:00Z'))).time, '2026-12-27T12:00:00.000Z'));
ok('Piotrków: tylko w pobliżu', () => { const s = { piotrkow: parsePiotrkow(page(), now) }; assert.equal(piotrkowNear(s, 51.405, 19.703).length, 1); assert.equal(piotrkowNear(s, 52.37, 16.93).length, 0); });
ok('czas depeszy na przełomie roku', () => assert.equal(metarTime('METEO EPPT 312330Z', new Date('2027-01-01T00:05:00Z')), '2026-12-31T23:30:00.000Z'));
ok('alarm T–Td tylko gdy oba ≤ 0', () => {
  const a = (t, d) => spreadState(t, d, TH).alarm;
  assert.deepEqual([a(0, 0), a(-5, -5), a(-5, -4.8), a(5, 5), a(-5, -6), a(0.04, 0.04), a(0.2, 0.2)], [true, true, true, false, false, true, false]);
});
ok('alarm zawsze NIELOTNE', () => assert.equal(assess({ temp: -2, dew: -2, wind10: 1 }, { ...TH, spreadNogo: -5, spreadWarn: -5 }).level, 2));
ok('progi z sieci są sprawdzane', () => { const c = cleanThresholds({ windWarn: 5, windNogo: 'x', gustWarn: null, obce: 1, nightIsWarn: true }); assert.deepEqual(c, { ...TH, windWarn: 5, nightIsWarn: true }); });
ok('synchronizacja: decyzje', () => {
  const r = { updated: '2026-02' };
  assert.equal(decide(null, { updated: null }), 'none');
  assert.equal(decide(null, { updated: '2026-01', pending: true, hasToken: true }), 'push');
  assert.equal(decide(r, { updated: null }), 'adopt');
  assert.equal(decide(r, { updated: '2026-01', pending: true, hasToken: true }), 'adopt');
  assert.equal(decide(r, { updated: '2026-03', pending: true, hasToken: true }), 'push');
  assert.equal(decide(r, { updated: '2026-03', pending: true, hasToken: false }), 'none');
  assert.equal(decide(r, { updated: '2026-02' }), 'none');
});
ok('IMGW telemetria: czas UTC', () => assert.equal(new Date(meteoToObs({ wiatr_srednia_predkosc_data: '2026-12-27 12:00:00' }).time).toISOString(), '2026-12-27T12:00:00.000Z'));
