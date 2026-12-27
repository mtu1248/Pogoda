import assert from 'node:assert/strict';
import { parsePiotrkow } from '../collector/piotrkow.mjs';
import { metarTime, metarItem, newestMetars } from '../js/metar.js';
import { piotrkowToObs, piotrkowNear, meteoToObs, metarToObs, parseMetarCsv, pickMeteo, rainRate, synopToObs, synopMatches } from '../js/sources.js';
import { spreadState, assess } from '../js/assess.js';
import { cleanThresholds, cleanHubs, mergeHubs, decide } from '../js/sync.js';
import { DEFAULT_THRESHOLDS as TH, DEFAULT_HUBS, DEFAULT_SETTINGS, IMGW_SYNOP } from '../js/config.js';
import { migrateHubs, getSettings } from '../js/store.js';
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
ok('alarm zawsze NIELOTNE', () => assert.equal(assess({ temp: -2, dew: -2, wind10: 1 }, { ...TH, spreadWarn: -5 }).level, 2));
ok('minima z sieci są sprawdzane', () => { const c = cleanThresholds({ windWarn: 5, windNogo: 'x', gustWarn: null, obce: 1, nightIsWarn: true }); assert.deepEqual(c, { ...TH, windWarn: 5, nightIsWarn: true }); });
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
const hub = (id, u, x = {}) => ({ id, name: id, lat: 51, lon: 19, ...(u ? { u } : {}), ...x });
const ids = l => l.filter(h => !h.del).map(h => h.id).sort().join();
ok('lokalizacje: dwie osoby dodają naraz', () => assert.equal(ids(mergeHubs([hub('a'), hub('b', '2')], [hub('a'), hub('c', '2')])), 'a,b,c'));
ok('lokalizacje: usunięta nie wraca, nowsza edycja wygrywa', () => {
  assert.equal(ids(mergeHubs([{ id: 'a', del: true, u: '3' }], [hub('a', '2')])), '');
  assert.equal(mergeHubs([hub('a', '2', { name: 'stara' })], [hub('a', '3', { name: 'nowa' })])[0].name, 'nowa');
});
ok('lokalizacje: złe wpisy odrzucane', () => assert.equal(cleanHubs([hub('"><b>'), hub('a', '', { lat: 'x' }), hub('b', '', { lon: 999 }), null, hub('ok')]).length, 1));
ok('lokalizacje: przejście ze starej wersji', () => {
  const m = migrateHubs([DEFAULT_HUBS[0], { ...DEFAULT_HUBS[1], lat: 52.4 }, hub('h1')]);
  assert.equal(ids(m), 'debina,h1,warta'); assert.equal(m.find(h => h.id === 'warta').u, undefined);
  assert.equal(ids(mergeHubs(DEFAULT_HUBS, m)), 'debina,h1,warta'); assert.equal(ids(migrateHubs(null)), 'debina,piotrkow,warta');
});
ok('wysokość: po otwarciu zawsze 60 m, także gdy zapisana była inna', () => {
  let v; globalThis.localStorage = { getItem: () => v };
  v = null; assert.equal(getSettings().altitude, 60); assert.equal(DEFAULT_SETTINGS.altitude, 60);
  v = '{"altitude":120}'; assert.equal(getSettings().altitude, 60);
  v = '{"altitude":120,"v":2}'; assert.equal(getSettings().altitude, 60);
  v = '{"altitude":90}'; assert.equal(getSettings().altitude, 60);
});
ok('METAR surowy', () => {
  const m = metarItem('EPLL 271330Z 25006G18KT 220V280 3500 -DZ BR OVC004 M01/M03 Q1014 =', new Date('2026-12-27T13:40Z'));
  assert.deepEqual([m.icaoId, m.temp, m.dewp, m.wdir, m.wspd, m.wgst, m.obsTime], ['EPLL', -1, -3, 250, 6, 18, Date.parse('2026-12-27T13:30Z') / 1000]);
  const o = metarToObs(m); assert.equal(o.vis, 3500); assert.equal(o.code, 53);
  assert.equal(metarItem('EPLL 271330Z VRB02KT CAVOK 00/M00 Q1014').dewp, 0); assert.equal(metarItem('EPLL 271330Z NIL='), null);
});
ok('METAR: najnowszy z kilku źródeł', () => assert.equal(newestMetars([{ icaoId: 'A', obsTime: 1 }], [{ icaoId: 'A', obsTime: 2 }, { icaoId: 'B', obsTime: 1 }]).find(m => m.icaoId === 'A').obsTime, 2));
ok('METAR: archiwum CSV', () => { const l = parseMetarCsv('station,valid,metar\nEPLL,2025-03-01 00:30,EPLL 010030Z 14007KT 6000 OVC006 01/00 Q1019\n'); assert.equal(l.length, 1); assert.equal(l[0].obsTime, Date.parse('2025-03-01T00:30Z') / 1000); });
ok('IMGW telemetria: stare wartości odrzucane', () => {
  const d = '2026-12-27 13:20:00', o = meteoToObs({ wiatr_srednia_predkosc: '2.5', wiatr_srednia_predkosc_data: d, wiatr_poryw_10min: '11', wiatr_poryw_10min_data: '2026-11-27 18:00:00',
    wiatr_predkosc_maksymalna: '3.4', wiatr_predkosc_maksymalna_data: d, temperatura_powietrza: '4.9', temperatura_powietrza_data: '2026-12-27 12:40:00', wilgotnosc_wzgledna: '95.3', wilgotnosc_wzgledna_data: d });
  assert.equal(o.gust10, 3.4); assert.equal(o.temp, 4.9); assert(Math.abs(o.dew - 4.2) < .1);
});
ok('stacje opadowe: wybór, świeżość i ocena', () => {
  const d = '2026-12-27 13:50:00', t = Date.parse('2026-12-27T14:10Z');
  const rain = (n, lat, p, dt = d) => ({ nazwa_stacji: n, lat: String(lat), lon: '19.7', opad_10min: p, opad_10min_data: dt });
  const wind = { ...rain('SULEJÓW', 51.35, '0'), wiatr_srednia_predkosc: '2', wiatr_srednia_predkosc_data: d };
  const l = pickMeteo([rain('PLUCICE', 51.41, '0', '2026-12-17 06:40:00'), rain('JAROSTY', 51.45, '0.5'), rain('DALEKO', 51.9, '1'), wind, { nazwa_stacji: 'X', lat: '51.4', lon: '19.7' }], 51.405, 19.703, 2, t);
  assert.deepEqual(l.map(o => o.station), ['SULEJÓW', 'JAROSTY']); assert.equal(l[1].precip, 3); assert.equal(assess(l[1], TH, 60).level, 2);
  assert.equal(assess({ ...l[1], precip: rainRate(0.1) }, TH, 60).level, 1); assert.equal(assess({ ...l[1], precip: rainRate(0) }, TH, 60).level, 0);
});
ok('IMGW synop: narastająca suma opadu nie jest natężeniem', () => assert.equal(synopToObs({ data_pomiaru: '2026-12-27', godzina_pomiaru: '13', suma_opadu: '0.7' }).precip, undefined));
ok('IMGW synop: numery stacji zgodne z nazwami', () => {
  const st = id => IMGW_SYNOP.find(s => s.id === id);
  assert.equal(st(12455).name, 'Wieluń'); assert.equal(st(12500).name, 'Jelenia Góra'); assert.equal(new Set(IMGW_SYNOP.map(s => s.id)).size, IMGW_SYNOP.length);
  assert(synopMatches(st(12455), 'Wieluń')); assert(!synopMatches(st(12455), 'Jelenia Góra')); assert(!synopMatches(undefined, 'Wieluń'));
});
