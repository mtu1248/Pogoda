// Ustawienia (localStorage) i dziennik raportów pilotów (IndexedDB).
import { DEFAULT_SETTINGS, DEFAULT_HUBS } from './config.js';
import { cleanThresholds, cleanHubs } from './sync.js';

const K = { settings: 'sfp.settings', hubs: 'sfp.hubs', loc: 'sfp.loc', lastFc: 'sfp.lastFc', theme: 'sfp.theme', sync: 'sfp.sync', token: 'sfp.ghToken', collect: 'sfp.lastCollect', shift: 'sfp.shift' };

const read = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };
const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));

export function getSettings() {
  const s = read(K.settings, {});
  // Do 2.1.x wysokość 120 m była domyślna i zapisywała się przy każdej zmianie ustawień: jednorazowo przejdź na nową domyślną.
  if (!s.v && s.altitude === 120) delete s.altitude;
  return { ...DEFAULT_SETTINGS, ...s, v: 2, thresholds: cleanThresholds(s.thresholds) };
}
export const saveSettings = s => write(K.settings, s);
export const resetSettings = () => localStorage.removeItem(K.settings);

// Pełna lista razem ze śladami po usuniętych (potrzebne do synchronizacji); widoczne są tylko wpisy bez `del`.
export function getHubs() { return migrateHubs(read(K.hubs, null)); }
export const saveHubs = h => write(K.hubs, h);
// Lista z wersji do 2.1.x nie ma znaczników zmian: własne i zmienione wpisy oraz usunięte domyślne dostają stary znacznik.
export function migrateHubs(list) {
  if (!Array.isArray(list)) return DEFAULT_HUBS.map(h => ({ ...h }));
  if (list.some(h => h.u || h.del)) return cleanHubs(list);
  const u = '2026-12-01T00:00:00.000Z', def = new Map(DEFAULT_HUBS.map(h => [h.id, h]));
  const same = h => { const d = def.get(h.id); return d && d.name === h.name && d.lat === h.lat && d.lon === h.lon; };
  return cleanHubs([...list.map(h => same(h) ? h : { ...h, u }),
    ...DEFAULT_HUBS.filter(d => !list.some(h => h.id === d.id)).map(d => ({ id: d.id, del: true, u }))]);
}

export const getLoc = () => read(K.loc, null);
export const saveLoc = l => write(K.loc, l);

export const getLastForecast = () => read(K.lastFc, null);
export const saveLastForecast = f => { try { write(K.lastFc, f); } catch { /* pełny storage */ } };

export const getTheme = () => read(K.theme, 'auto');
export const saveTheme = t => write(K.theme, t);

// Stan synchronizacji minimów: updated = czas ostatniej zmiany (ISO), pending = zmiana jeszcze niewysłana.
export const getSync = () => read(K.sync, { updated: null, pending: false });
export const saveSync = s => write(K.sync, s);
export const getToken = () => read(K.token, '');
export const saveToken = t => t ? write(K.token, t) : localStorage.removeItem(K.token);

export const getLastCollect = () => read(K.collect, 0);
export const saveLastCollect = t => write(K.collect, t);

// Godziny lotów w raporcie wszystkich lokalizacji.
export const getShift = () => read(K.shift, { from: '20:00', to: '06:00' });
export const saveShift = s => write(K.shift, s);

// ---------- IndexedDB: raporty pilotów ----------
let dbp;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open('pogoda', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('reports')) d.createObjectStore('reports', { keyPath: 'id', autoIncrement: true });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}

async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction('reports', mode);
    const out = fn(t.objectStore('reports'));
    t.oncomplete = () => res(out.result ?? out);
    t.onerror = () => rej(t.error);
  });
}

export const addReport = r => tx('readwrite', s => s.add({ ...r, created: new Date().toISOString() }));
export const deleteReport = id => tx('readwrite', s => s.delete(id));
export const listReports = () => tx('readonly', s => s.getAll());

export function toCSV(rows) {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  const esc = v => { const s = v == null ? '' : String(v); return /[";\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  return '﻿' + [cols.join(';'), ...rows.map(r => cols.map(c => esc(r[c])).join(';'))].join('\n');
}

export function download(name, text, type = 'text/csv') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
