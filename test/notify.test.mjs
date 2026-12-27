import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findWindows, rateHours, decideWindow, isQuiet, cleanPush, spanText, eventText, localTime, DEFAULT_PUSH } from '../js/windows.js';
import { newKeys, seal, unseal, subId } from '../js/pushbox.js';
import { encrypt, vapid, publicKey } from '../collector/webpush.mjs';
import { run } from '../collector/notify.mjs';
import { DEFAULT_THRESHOLDS as TH } from '../js/config.js';
const ok = async (n, f) => { await f(); console.log('ok', n); };

// 2026-06-10 12:10 czasu polskiego (UTC+2). Mapa godzin: znak = ocena (0 LOTNE, 1, 2), od 12:00.
const T0 = Date.parse('2026-06-10T10:10:00Z'), H = 3600e3, Q = { ...DEFAULT_PUSH, quiet: false };
const rate = (map, now = T0) => [...map].map((c, i) => ({ time: localTime(Math.floor(T0 / H) * H + i * H), level: +c, why: +c ? ['porywy'] : [] })).filter(h => h.time >= localTime(now).slice(0, 13) + ':00');
await ok('okna: granice i koniec prognozy', () => {
  const w = findWindows(rate('2200022200'));
  assert.deepEqual(w.map(x => [x.from.slice(11), x.to.slice(11), x.n, x.open]), [['14:00', '17:00', 3, false], ['20:00', '22:00', 2, true]]);
});
await ok('nowe okno: raz, potem cisza', () => {
  const m = '222222000002222', a = decideWindow(null, rate(m), Q, T0);
  assert.equal(eventText('Pajęczno', a.event, T0), 'Pajęczno: LOTNE dziś 18:00–23:00');
  assert.equal(decideWindow(a.state, rate(m, T0 + H), Q, T0 + H).event, null);
});
await ok('za krótkie i zbyt odległe okna pomijane', () => {
  assert.equal(decideWindow(null, rate('2200222222'), Q, T0).event, null);
  assert.equal(decideWindow(null, rate('2'.repeat(14) + '00000'), Q, T0).event, null);
  assert(decideWindow(null, rate('2'.repeat(12) + '00000'), Q, T0).event);
});
await ok('odwołanie dopiero po drugim sprawdzeniu, bez powtórek', () => {
  const s0 = decideWindow(null, rate('222222000002222'), Q, T0).state, bad = '222222222222222';
  const a = decideWindow(s0, rate(bad), Q, T0 + 9e5); assert.equal(a.event, null);
  assert.equal(decideWindow(a.state, rate('222222000002222'), Q, T0 + 18e5).state.miss, undefined);
  const b = decideWindow(a.state, rate(bad), Q, T0 + 18e5);
  assert.equal(eventText('X', b.event, T0), 'X: okno odwołane (było dziś 18:00–23:00). NIELOTNE: porywy');
  assert.equal(decideWindow(b.state, rate('222222000002222'), Q, T0 + 27e5).event, null);
  assert.equal(decideWindow(b.state, rate('222222000002222', T0 + 3 * H), Q, T0 + 3 * H).event.type, 'new');
});
await ok('przesunięcie: 1 h bez powiadomienia, 2 h z powiadomieniem', () => {
  const s0 = { ...decideWindow(null, rate('222222000002222'), Q, T0).state, miss: 1 };
  assert.equal(decideWindow(s0, rate('222222200002222'), Q, T0).event, null);
  assert.equal(eventText('X', decideWindow(s0, rate('222222000222222'), Q, T0).event, T0), 'X: zmiana, LOTNE dziś 18:00–21:00');
});
await ok('cisza nocna: czeka, nie gubi', () => {
  const now = T0 + 11 * H; // 23:10
  assert(isQuiet(DEFAULT_PUSH, localTime(now))); assert(!isQuiet(DEFAULT_PUSH, '2026-06-10T06:00'));
  const m = '2'.repeat(18) + '0000000022', r = decideWindow(null, rate(m, now), DEFAULT_PUSH, now);
  assert.deepEqual(r, { state: null, event: null });
  assert.equal(decideWindow(null, rate(m, T0 + 18 * H), DEFAULT_PUSH, T0 + 18 * H).event.type, 'new');
});
await ok('opisy przedziałów', () => {
  const w = (from, to, open) => spanText({ from, to, open }, T0);
  assert.equal(w('2026-06-10T22:00', '2026-06-11T04:00'), 'dziś 22:00 – jutro 04:00');
  assert.equal(w('2026-06-10T20:00', '2026-06-11T00:00'), 'dziś 20:00–00:00');
  assert.equal(w('2026-06-10T11:00', '2026-06-10T19:00'), 'teraz, do 19:00');
  assert.equal(w('2026-06-10T12:00', '2026-06-13T00:00', true), 'teraz, co najmniej do sob 13.06 00:00');
});
const calm = { temp: 12, dew: 4, hum: 60, precip: 0, precipProb: 0, code: 1, vis: 20000, wind10: 2, wind80: 4, wind120: 5, gust10: 4, isDay: 1 };
await ok('świeży pomiar w pobliżu obniża tylko bieżącą godzinę', () => {
  const hrs = [0, 1, 2].map(i => ({ ...calm, time: localTime(T0 + i * H).slice(0, 13) + ':00' })), o = { dist: 10, time: new Date(T0).toISOString(), wind10: 9 };
  assert.deepEqual(rateHours(hrs, [o], TH, 60, T0).map(h => h.level), [2, 0, 0]);
  assert.equal(rateHours([hrs[0], { ...hrs[1], wind10: null }, hrs[2]], [], TH, 60, T0).length, 1);
  assert.equal(rateHours(hrs, [{ ...o, dist: 50 }], TH, 60, T0)[0].level, 0);
  assert.equal(rateHours(hrs, [{ ...o, time: new Date(T0 - 2 * H).toISOString() }], TH, 60, T0)[0].level, 0);
});
await ok('ustawienia z sieci są sprawdzane', () => assert.deepEqual(cleanPush({ min: 'x', lead: 99, alt: 60, off: ['"<', 'ok'], model: 'a&b' }), { ...DEFAULT_PUSH, off: ['ok'] }));

await ok('Web Push: przykład z RFC 8291', () => {
  const b = encrypt('When I grow up, I want to be a watermelon', 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', 'BTBZMqHH6r4Tts7J_aSIgg',
    { salt: Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url'), prv: Buffer.from('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', 'base64url') });
  assert.equal(b.toString('base64url'), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});
await ok('VAPID: podpis się weryfikuje', async () => {
  const k = await newKeys(), prv = k.secret.split('.')[0]; assert.equal(publicKey(prv), k.key);
  const t = /t=([^,]+), k=(.+)$/.exec(vapid('https://web.push.apple.com/abc', prv, 'https://example.com/')), [h, p, s] = t[1].split('.'), raw = Buffer.from(t[2], 'base64url');
  const key = crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') } });
  assert(crypto.verify('sha256', Buffer.from(h + '.' + p), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')));
  assert.equal(JSON.parse(Buffer.from(p, 'base64url')).aud, 'https://web.push.apple.com');
});

await ok('zbieracz: cały przebieg', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'push-')), k = await newKeys(), logs = [];
  const put = (f, o) => fs.writeFileSync(path.join(dir, f), JSON.stringify(o)), state = () => JSON.parse(fs.readFileSync(path.join(dir, 'push-state.json')));
  const ep = n => `https://web.push.apple.com/tajne-${n}`, ids = await Promise.all([1, 2].map(n => subId(ep(n))));
  const subs = {}; for (const n of [1, 2]) subs[ids[n - 1]] = await seal(k.box, { endpoint: ep(n), p256dh: 'p', auth: 'a' });
  put('push.json', { key: k.key, box: k.box, conf: { ...Q, off: ['b'] }, subs });
  put('hubs.json', { hubs: [{ id: 'a', name: 'Pajęczno', lat: 51.1, lon: 18.9 }, { id: 'b', name: 'B', lat: 52, lon: 17 }, { id: 'c', del: true }] });
  put('latest.json', {});
  const time = [...Array(24).keys()].map(i => localTime(Math.floor(T0 / H) * H + i * H));
  const f = k => time.map((_, i) => k(i)), good = i => i >= 6 && i < 11;
  const forecast = async () => ({ hourly: { time, temperature_2m: f(() => 12), dew_point_2m: f(() => 2), relative_humidity_2m: f(() => 50), precipitation: f(i => good(i) ? 0 : 3), wind_speed_10m: f(() => 2), wind_speed_80m: f(() => 3), wind_speed_120m: f(() => 4), wind_gusts_10m: f(() => 3) } });
  const sent = []; let code = () => 500;
  const go = (x = {}) => run({ dir, secret: k.secret, nowMs: T0, forecast, deliver: async (s, p) => { sent.push([s.endpoint, p.body]); return code(s); }, log: (...a) => logs.push(a.join(' ')), ...x });
  await go({ secret: '' }); assert.equal(state().error, 'no-secret');
  await go({ secret: (await newKeys()).secret }); assert.equal(state().error, 'bad-secret'); assert.equal(sent.length, 0);
  await go(); assert.equal(state().error, 'send'); assert.deepEqual(state().hubs, {});
  sent.length = 0; code = s => s.endpoint === ep(2) ? 410 : 201;
  await go(); assert.deepEqual(sent.map(x => x[1]), Array(2).fill('Pajęczno: LOTNE dziś 18:00–23:00')); assert.deepEqual(state().dead, [ids[1]]); assert.equal(state().error, undefined);
  sent.length = 0; await go(); assert.equal(sent.length, 0);
  await go({ testId: ids[0] }); assert.equal(sent.length, 1); assert(state().test.ok);
  await go({ forecast: async () => { throw new Error('x'); } }); assert.equal(state().hubs.a.to, '2026-06-10T23:00'); assert.equal(state().error, 'forecast');
  for (const t of [logs.join(), ...['push.json', 'push-state.json'].map(x => fs.readFileSync(path.join(dir, x), 'utf8'))]) assert(!t.includes('tajne'));
  await assert.rejects(unseal(k.box, (await newKeys()).secret.split('.')[1], subs[ids[0]]));
  fs.rmSync(dir, { recursive: true });
});
