import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decodeGif } from '../collector/gif.mjs';
import { icingFile, saveIcing } from '../collector/icing.mjs';
import { icingNote, ratePeriod, warsaw, withPastIcing } from '../js/history.js';
import { toPixel } from '../js/icing.js';
import { DEFAULT_HUBS as HUBS, DEFAULT_THRESHOLDS as TH } from '../js/config.js';
const ok = async (n, f) => { await f(); console.log('ok', n); };
const H = 36e5, RUN = Date.UTC(2026, 11, 28, 12), NOW = RUN + 3.5 * H;
// Prosty koder GIF (kody bez kompresji), żeby test sprawdzał prawdziwy dekoder.
const COLORS = [[255, 255, 255], [0, 0, 0], [0, 200, 0], [220, 210, 50]];
function gif(w, h, px) {
  const out = []; let acc = 0, n = 0; const put = c => { acc |= c << n; n += 3; while (n >= 8) { out.push(acc & 255); acc >>= 8; n -= 8; } };
  put(4); px.forEach((c, i) => { if (i && i % 2 === 0) put(4); put(c); }); put(5); if (n) out.push(acc & 255);
  const body = []; for (let i = 0; i < out.length; i += 255) { const p = out.slice(i, i + 255); body.push(p.length, ...p); }
  return Uint8Array.from([...Buffer.from('GIF87a'), w & 255, w >> 8, h & 255, h >> 8, 0x81, 0, 0, ...COLORS.flat(), 0x2C, 0, 0, 0, 0, w & 255, w >> 8, h & 255, h >> 8, 0, 2, ...body, 0, 0x3B]);
}
const G = { 0: '35q.cn3.9hd.6bl.6bl.bv3.35q.ds', 1: '6bo.6bo.cn2.cn3.6bk.6bk', 2: 'bv0.1zj.1sd.39d.9j5.9j5.9j3.bwe', 3: '2do.c9b.8p9.6bl.6dd.6dd.9of.clb.2yo', 4: 'e8.ow.g0.6r4.6q0.cn2.cn3.6ps.e8', 5: '2go.c9z.8pf.6c3.6c3.6c1.b4x.341.ow', 6: '35k.cn2.9j7.6ch.6ch.b4f.32n.lc', 7: 'f.6.3.bur.cg2.qu.1g.e.7', 8: '68e.cn3.6ep.6dd.6dd.6ep.cn3.68e', 9: 'o.by6.c03.6ip.6ip.6ip.byf.35q.e0', '-': '3k.3k.3k.3k.3k.3k' };
function map(t, spot) {
  const px = new Array(800 * 618).fill(0); for (let y = 36; y < 582; y++) px.fill(2, y * 800 + 36, y * 800 + 654);
  if (spot) { const [x, y] = toPixel(spot.lat, spot.lon).map(Math.round); px[y * 800 + x] = 3; }
  const s = new Date(t).toISOString(); let x = 440;
  for (const ch of `${s.slice(8, 10)}-111-${s.slice(0, 4)}${s.slice(11, 13)}111`) { for (const c of G[ch].split('.')) { const v = parseInt(c, 36); for (let b = 0; b < 15; b++) if (v >> b & 1) px[(594 + b) * 800 + x] = 1; x++; } x += 3; }
  return gif(800, 618, px);
}
const times = ['000', '001', '002', '003', '004', '005', '006'];
const server = (frame, log = []) => async p => { log.push(p); return p.endsWith('/seq') ? { times, '0to450mAGL': { files: '/<time>.GIF' } } : frame(+/(\d{3})\.GIF/.exec(p)[1]); };
const maps = times.map((_, i) => map(RUN + i * H, i >= 5 ? HUBS[1] : null)), good = i => maps[i];
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'icing-')), read = () => fs.readFileSync(path.join(out, icingFile(RUN)), 'utf8').trim().split('\n').map(l => JSON.parse(l));

await ok('dekoder GIF', () => {
  const im = decodeGif(gif(3, 2, [0, 1, 2, 3, 2, 1])); assert.deepEqual([im.width, im.height, [...im.data].filter((_, i) => i % 4 === 0)], [3, 2, [255, 0, 0, 220, 0, 0]]);
  assert.throws(() => decodeGif(Uint8Array.from([1, 2, 3])));
});
await ok('zapis przebiegu, powtórka bez zmian, nowa lokalizacja dopisana', async () => {
  assert.match(await saveIcing(out, HUBS.slice(0, 2), server(good), NOW), /^zapisano 2026-12-28T12/);
  assert.deepEqual(read()[0].pts.map(p => p.v), [[0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 5, 5]]);
  const log = []; assert.equal(await saveIcing(out, HUBS.slice(0, 2), server(good, log), NOW + H), 'bez zmian'); assert.equal(log.length, 2);
  await saveIcing(out, HUBS, server(good), NOW + H); assert.deepEqual(read().map(l => l.pts.length), [2, 1]);
});
await ok('podmiana map na serwerze i nieczytelna mapa nie psują zapisu', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'icing-')), stale = map(RUN - 2 * H, null);
  assert.equal(await saveIcing(dir, HUBS, server(i => i === 4 ? stale : maps[i]), NOW), 'mapy w trakcie podmiany');
  await assert.rejects(saveIcing(dir, HUBS, server(() => gif(3, 2, [0, 0, 0, 0, 0, 0])), NOW)); assert.equal(fs.readdirSync(dir).length, 0);
});
await ok('raport: tylko prognoza znana przed daną godziną', () => {
  const calm = { temp: 5, dew: -3, hum: 55, precip: 0, vis: 20000, wind10: 2, wind80: 3, wind120: 3, gust10: 3, code: 1 }, hours = times.map((_, i) => ({ ...calm, time: warsaw(new Date(RUN + i * H)) }));
  const got = withPastIcing(HUBS[1], hours, read()); assert.deepEqual(got.map(h => h.icing), [undefined, undefined, undefined, undefined, 0, 5, 5]);
  const r = ratePeriod(got, [], hours[0].time, warsaw(new Date(RUN + 7 * H)), TH, 60); assert.deepEqual(r.cnt, [5, 2, 0]); assert.equal(r.verdict.key, 'ask');
  assert.deepEqual(icingNote(r.hours), { warned: true, text: 'IMGW ostrzegał o oblodzeniu do 450 m przez 2 h, ryzyko do 50%. Zapis obejmuje 3 z 7 h.' });
  assert.match(icingNote(ratePeriod(withPastIcing({ lat: 54, lon: 20 }, hours, read()), [], hours[0].time, hours[3].time, TH, 60).hours).text, /brak zapisu/);
  const newer = [...read(), { run: new Date(RUN + 3 * H).toISOString(), saved: new Date(RUN + 5.5 * H).toISOString(), pts: [{ ...HUBS[1], v: [9, 9, 9, 9] }] }];
  assert.deepEqual(withPastIcing(HUBS[1], hours, newer).slice(4).map(h => h.icing), [0, 5, 9]);
});
