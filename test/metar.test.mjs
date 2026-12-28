import assert from 'node:assert/strict';
import { metarItem, tafValid } from '../js/metar.js';
import { metarToObs, nearestTafs, piotrkowToObs, relHum } from '../js/sources.js';
import { assess } from '../js/assess.js';
import { DEFAULT_THRESHOLDS } from '../js/config.js';
const ok = (n, f) => { f(); console.log('ok', n); };
const now = new Date('2026-12-28T08:10Z'), TH = { ...DEFAULT_THRESHOLDS, spreadWarn: 0, humWarn: 96, humNogo: 96 };
const obs = s => metarToObs(metarItem(`EPPO 280800Z 20005KT ${s} Q1007 =`, now)), lv = s => assess(obs(s), TH, 60).level;

ok('wilgotność z METAR: 3/2 to 93%', () => { const o = obs('9999 -RA BKN017 BKN030 03/02'); assert.equal(Math.round(o.hum), 93); assert(o.humCalc); });
ok('wilgotność: mróz, 100% i brak punktu rosy', () => {
  assert.equal(Math.round(obs('9999 M01/M03').hum), 86); assert.equal(relHum(2, 2), 100); assert.equal(obs('9999 03///').hum, null);
  assert.match(assess(obs('9999 05/05'), TH, 60).reasons.map(r => r.text).join(), /ok\. 100% \(z T i Td\)/);
});
ok('wilgotność ze stacji Piotrków', () => assert.equal(Math.round(piotrkowToObs({ t: now.toISOString(), temp: 1, dew: 0, avg10: { kt: 5 } }).hum), 93));
ok('opad z METAR wchodzi do oceny', () => {
  assert.deepEqual(['9999', '9999 -RA', '9999 -DZ', '9999 RA', '9999 +SHRA', '9999 SHGS', '9999 VCSH'].map(w => lv(w + ' BKN020 08/02')), [0, 1, 1, 2, 2, 2, 0]);
  assert.equal(lv('6000 -RA BR BKN020 08/02'), 1);
});
ok('burza bez opadu i w pobliżu', () => assert.deepEqual([lv('9999 TS BKN020CB 18/10'), lv('9999 VCTS BKN020CB 18/10')], [2, 1]));
ok('mgła: pełna NIELOTNE, przyziemna i płaty WARUNKOWO', () => assert.deepEqual(['0300 FG', '0300 FZFG', '9999 MIFG', '4000 BCFG', '9999 VCFG'].map(w => lv(w + ' 08/02')), [2, 2, 1, 1, 1]));
ok('prognoza TREND nie jest pomiarem', () => {
  const o = metarToObs(metarItem('EPWA 280800Z 18006KT CAVOK 08/02 Q1009 TEMPO 0800 +SHRA FG BKN002', now));
  assert.deepEqual([o.vis, o.code, o.rain, o.ceiling, o.wx.length], [10000, null, null, null, 0]);
});
ok('TAF: ważność i odwołanie', () => {
  assert(tafValid('EPPO 280530Z 2806/2906 21005KT', now)); assert(!tafValid('EPRA 272330Z 2800/2808 29008KT', now)); assert(tafValid('EPKT 272330Z 2800/2824 25004KT', now));
  assert(!tafValid('EPZG 272130Z 2721/2906 CNL', now)); assert(tafValid('EPPO 311730Z 3118/0118 21005KT', new Date('2026-12-31T20:00Z')));
  assert.deepEqual(nearestTafs({ taf: [{ icaoId: 'EPPO', rawTAF: 'EPPO 272130Z 2721/2906 CNL' }, { icaoId: 'EPZG', rawTAF: 'EPZG 280530Z 2806/2815 20007KT' }] }, 52.37, 16.93, 2, now).map(t => t.icao), ['EPZG']);
});
