// Zapis prognoz oblodzenia IMGW: z każdego nowego przebiegu ryzyko godzina po godzinie w punktach wszystkich lokalizacji.
// archive/RRRR/MM/icing-RRRR-MM-DD.jsonl (data UTC początku przebiegu), linia = {run, saved, pts: [{lat, lon, v: [klasa 0–11 albo null]}]}.
import fs from 'node:fs';
import path from 'node:path';
import { riskAt, validTime } from '../js/icing.js';
import { decodeGif } from './gif.mjs';

const H = 36e5, same = (a, b) => Math.abs(a.lat - b.lat) < 1e-4 && Math.abs(a.lon - b.lon) < 1e-4;
export const icingFile = run => { const d = new Date(run).toISOString().slice(0, 10); return path.join('archive', ...d.split('-').slice(0, 2), `icing-${d}.jsonl`); };

/** get(ścieżka) -> JSON albo Uint8Array. Zwraca opis wyniku; przebieg już zapisany dla wszystkich punktów kosztuje jeden obrazek. */
export async function saveIcing(out, points, get, now = Date.now()) {
  const seq = await get('/image/oblodzenie/seq'), files = seq['0to450mAGL']?.files, times = seq.times;
  if (!files || !times?.length) throw new Error('zmieniony format danych');
  const frame = async t => { const im = decodeGif(await get(files.replace('<time>', t))); return { im, run: validTime(im, new Date(now)) - t * H }; };
  const head = await frame(times[0]), run = head.run;
  if (!(run > now - 48 * H && run <= now)) throw new Error('nieczytelna godzina na mapie albo stara mapa');
  const file = path.join(out, icingFile(run)), iso = new Date(run).toISOString();
  const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(l => l.run === iso) : [];
  const todo = points.filter((p, i) => !old.some(l => l.pts.some(q => same(p, q))) && points.findIndex(q => same(p, q)) === i);
  if (!todo.length) return 'bez zmian';
  const rest = await Promise.all(times.slice(1).map(frame));
  // Podczas podmiany plików na serwerze część klatek jest jeszcze stara: poczekaj na następne uruchomienie.
  if (rest.some(f => f.run > now - 96 * H && f.run !== run)) return 'mapy w trakcie podmiany';
  const v = p => { const r = []; [head, ...rest].forEach((f, i) => { r[+times[i]] = f.run === run ? riskAt(f.im, p.lat, p.lon) : null; }); return Array.from(r, x => x ?? null); };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify({ run: iso, saved: new Date(now).toISOString(), pts: todo.map(p => ({ lat: p.lat, lon: p.lon, v: v(p) })) }) + '\n');
  return `zapisano ${iso}, punktów ${todo.length}`;
}
