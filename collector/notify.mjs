// Powiadomienia o oknach lotnych. Uruchamiane po collect.mjs, czyta i zapisuje katalog gałęzi `data` (OUT_DIR).
//   push.json       – zapisuje aplikacja: klucze publiczne, ustawienia, zaszyfrowane adresy urządzeń
//   push-state.json – zapisuje tylko ten skrypt: co ogłoszono, wynik ostatniej wysyłki, nieaktywne urządzenia
// Dziennik Actions jest publiczny: nie wypisywać adresów ani treści błędów, które mogą je zawierać.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_HUBS, DEFAULT_SETTINGS, IMGW_SYNOP } from '../js/config.js';
import { omToHours, haversine } from '../js/assess.js';
import { cleanHubs, cleanThresholds } from '../js/sync.js';
import * as src from '../js/sources.js';
import { cleanPush, rateHours, decideWindow, eventText, message } from '../js/windows.js';
import { unseal } from '../js/pushbox.js';
import { publicKey, send } from './webpush.mjs';

const SITE = 'https://mtu1248.github.io/Pogoda/';
const synopAt = new Map(IMGW_SYNOP.map(s => [s.id, s]));

export function observations(snap, lat, lon, nowMs) {
  const synop = (snap.synop || []).map(s => { const st = synopAt.get(+s.id_stacji); return src.synopMatches(st, s.stacja) ? { ...src.synopToObs(s), dist: haversine(lat, lon, st.lat, st.lon) } : null; })
    .filter(Boolean).sort((a, b) => a.dist - b.dist).slice(0, 2);
  return [...src.piotrkowNear(snap, lat, lon), ...src.nearestMetars(snap, lat, lon, 3), ...synop, ...src.pickMeteo(snap.meteo || [], lat, lon, 2, nowMs)];
}

export async function run({ dir, secret, testId = '', nowMs = Date.now(), forecast = src.fetchForecast, deliver = send, log = console.log }) {
  const read = f => { try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { return null; } };
  const push = read('push.json');
  if (!push?.key || !push.box) return log('Powiadomienia: niewłączone');
  const state = { hubs: {}, dead: [], ...read('push-state.json'), t: new Date(nowMs).toISOString() };
  delete state.error;
  const save = () => fs.writeFileSync(path.join(dir, 'push-state.json'), JSON.stringify(state, null, 1) + '\n');
  const stop = why => { state.error = why; save(); log('Powiadomienia:', why); };

  const [prv, boxPrv] = (secret || '').trim().split('.');
  if (!prv || !boxPrv) return stop('no-secret');
  try { if (publicKey(prv) !== push.key || publicKey(boxPrv) !== push.box) return stop('bad-secret'); } catch { return stop('bad-secret'); }

  state.dead = state.dead.filter(id => push.subs?.[id]);
  const subs = Object.entries(push.subs || {}).filter(([id]) => !state.dead.includes(id));
  // Zwraca liczbę urządzeń, które przyjęły powiadomienie.
  const sendTo = async (list, payload, ttl) => {
    const codes = await Promise.all(list.map(async ([id, box]) => {
      try {
        const code = await deliver(await unseal(push.box, boxPrv, box), payload, prv, SITE, ttl);
        if (code === 404 || code === 410) state.dead.push(id);
        return code;
      } catch { return 0; }
    }));
    log('Powiadomienia: kody', codes.join(','));
    return codes.filter(c => c >= 200 && c < 300).length;
  };

  if (testId) {
    const list = subs.filter(([id]) => id === testId);
    const ok = list.length ? await sendTo(list, { title: 'Powiadomienia działają', body: 'Tak będą przychodzić informacje o oknach lotnych.' }, 600) : 0;
    state.test = { id: testId, ok: ok > 0, t: state.t };
  }

  if (subs.length) {
    const conf = cleanPush(push.conf), th = cleanThresholds(read('settings.json')?.thresholds ?? DEFAULT_SETTINGS.thresholds), snap = read('latest.json') || {};
    const hubs = cleanHubs(read('hubs.json')?.hubs ?? DEFAULT_HUBS).filter(h => !h.del && !conf.off.includes(h.id));
    const next = {}, events = []; let failed = 0;
    for (const h of hubs) {
      const prev = state.hubs[h.id];
      try {
        const rated = rateHours(omToHours(await forecast(h.lat, h.lon, conf.model)), observations(snap, h.lat, h.lon, nowMs), th, conf.alt, nowMs);
        const { state: s, event } = decideWindow(prev, rated, conf, nowMs);
        if (event) events.push({ id: h.id, prev, type: event.type, text: eventText(h.name, event, nowMs) });
        if (s) next[h.id] = s;
      } catch { failed++; if (prev) next[h.id] = prev; }
    }
    if (failed) state.error = 'forecast';
    if (events.length) {
      const ok = await sendTo(subs, message(events), 3 * 3600);
      if (ok) state.last = { t: state.t, ok, ...message(events) };
      else { // nikt nie dostał: przy następnym sprawdzeniu spróbuj znowu
        state.error = 'send';
        for (const e of events) if (e.prev) next[e.id] = e.prev; else delete next[e.id];
      }
    }
    state.hubs = next;
    log('Powiadomienia: lokalizacje', hubs.length, 'zdarzenia', events.length, 'błędy prognozy', failed);
  }
  save();
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  await run({ dir: process.env.OUT_DIR || '.', secret: process.env.PUSH_KEY, testId: process.env.PUSH_TEST || '' });
