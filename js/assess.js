// Silnik oceny przydatności do lotu. Czyste funkcje (bez DOM) – testowalne w Node.
import { ICING_WARN, icingName, icingRange } from './icing.js';

export const LEVEL = { GO: 0, WARN: 1, NOGO: 2 };
export const LEVEL_NAME = ['LOTNE', 'WARUNKOWO', 'NIELOTNE'];

const H = [10, 80, 120];

// Wiatr na wysokości h z wartości 10/80/120 m.
// Interpolacja liniowa względem ln(h) (profil logarytmiczny), poniżej 10 m prawo potęgowe.
export function windAt(h, v10, v80, v120) {
  const v = [v10, v80, v120];
  if (v.some(x => x == null || Number.isNaN(x))) {
    // brak wyższych poziomów -> prawo potęgowe z wykładnikiem 1/7
    if (v10 == null) return null;
    return v10 * Math.pow(Math.max(h, 2) / 10, 1 / 7);
  }
  if (h <= 10) {
    const a = v80 > 0 && v10 > 0 ? Math.log(v80 / v10) / Math.log(8) : 1 / 7;
    return v10 * Math.pow(Math.max(h, 2) / 10, Math.max(0, Math.min(a, 0.6)));
  }
  for (let i = 0; i < 2; i++) {
    if (h <= H[i + 1]) {
      const t = Math.log(h / H[i]) / Math.log(H[i + 1] / H[i]);
      return v[i] + (v[i + 1] - v[i]) * t;
    }
  }
  return v120; // powyżej 120 m nie ekstrapolujemy
}

// Najsilniejszy wiatr w warstwie 0..alt (dron przelatuje przez całą warstwę).
export function maxWindInLayer(alt, v10, v80, v120) {
  const pts = [Math.min(alt, 10), alt];
  for (const h of H) if (h < alt) pts.push(h);
  return Math.max(...pts.map(h => windAt(h, v10, v80, v120) ?? 0));
}

// Profil do wykresu: co 10 m od 10 do 120.
export function windProfile(v10, v80, v120, g10) {
  const ex = g10 != null && v10 != null ? Math.max(0, g10 - v10) : null;
  const out = [];
  for (let h = 10; h <= 120; h += 10) {
    const w = windAt(h, v10, v80, v120);
    out.push({ h, wind: w, gust: ex != null && w != null ? w + ex : null });
  }
  return out;
}

const FOG = new Set([45, 48]);
const SNOW = new Set([71, 73, 75, 77, 85, 86]);
const STORM = new Set([95, 96, 99]);
const FREEZING = new Set([56, 57, 66, 67]);

export const WMO_PL = {
  0: 'bezchmurnie', 1: 'przeważnie pogodnie', 2: 'częściowe zachmurzenie', 3: 'pochmurno',
  45: 'mgła', 48: 'mgła osadzająca szadź', 51: 'mżawka słaba', 53: 'mżawka', 55: 'mżawka silna',
  56: 'marznąca mżawka', 57: 'marznąca mżawka silna', 61: 'deszcz słaby', 63: 'deszcz', 65: 'deszcz silny',
  66: 'marznący deszcz', 67: 'marznący deszcz silny', 71: 'śnieg słaby', 73: 'śnieg', 75: 'śnieg silny',
  77: 'ziarna śniegu', 80: 'przelotny deszcz', 81: 'przelotny deszcz', 82: 'ulewa',
  85: 'przelotny śnieg', 86: 'przelotny śnieg silny', 95: 'burza', 96: 'burza z gradem', 99: 'burza z gradem'
};

/**
 * Stan różnicy T–Td. Sama kondensacja to ostrzeżenie; NIELOTNE dopiero przy T ≤ icingTemp (ryzyko oblodzenia).
 * alarm = T–Td ≤ 0 i jednocześnie T ≤ 0°C (po zaokrągleniu do 0,1, tak jak na ekranie) – zawsze NIELOTNE.
 * @returns {null|{spread:number, level:number, cold:boolean, alarm:boolean, label:string}}
 */
export function spreadState(temp, dew, th) {
  if (temp == null || dew == null || Number.isNaN(temp - dew)) return null;
  const r1 = v => Math.round(v * 10) / 10 + 0;
  const spread = r1(temp - dew), cold = r1(temp) <= th.icingTemp;
  const alarm = spread <= 0 && r1(temp) <= 0;
  const level = alarm ? 2 : spread <= th.spreadWarn ? (cold ? 2 : 1) : 0;
  const label = alarm ? 'OBLODZENIE' : !level ? 'sucho, bez ryzyka' : cold ? 'ryzyko oblodzenia' : 'ryzyko kondensacji';
  return { spread, level, cold, alarm, label };
}

/**
 * Ocena jednej godziny.
 * @param {object} w  {temp, dew, hum, precip, precipProb, code, vis, wind10, wind80, wind120, gust10, isDay}
 * @param {object} th minima (DEFAULT_THRESHOLDS)
 * @param {number} alt wysokość lotu [m]
 * @returns {{level:number, reasons:Array<{level:number,param:string,text:string}>, wind:number, gust:number}}
 */
export function assess(w, th, alt = 120) {
  const reasons = [];
  const add = (level, param, text) => reasons.push({ level, param, text });

  const wind = maxWindInLayer(alt, w.wind10, w.wind80, w.wind120);
  // Porywy na wysokości: wiatr + nadwyżka porywu z 10 m (amplituda turbulencji ~ stała w warstwie).
  const excess = w.gust10 != null && w.wind10 != null ? Math.max(0, w.gust10 - w.wind10) : wind * 0.4;
  const gust = Math.max(w.gust10 ?? 0, wind + excess);

  // Wiatr
  if (wind >= th.windNogo) add(2, 'wiatr', `wiatr do ${alt} m: ${wind.toFixed(1)} m/s (≥ ${th.windNogo})`);
  else if (wind >= th.windWarn) add(1, 'wiatr', `wiatr do ${alt} m: ${wind.toFixed(1)} m/s (≥ ${th.windWarn})`);
  if (th.gustOn === false) { /* tylko wiatr stały */ }
  else if (gust >= th.gustNogo) add(2, 'porywy', `porywy ${gust.toFixed(1)} m/s (≥ ${th.gustNogo})`);
  else if (gust >= th.gustWarn) add(1, 'porywy', `porywy ${gust.toFixed(1)} m/s (≥ ${th.gustWarn})`);

  // Opad i zjawiska
  if (w.precip != null) {
    if (w.precip >= th.precipNogo) add(2, 'opad', `opad ${w.precip.toFixed(1)} mm/h (≥ ${th.precipNogo})`);
    else if (w.precip >= th.precipWarn) add(1, 'opad', `opad ${w.precip.toFixed(1)} mm/h`);
  }
  if (w.precipProb != null && w.precipProb >= th.precipProbWarn && !(w.precip >= th.precipWarn))
    add(1, 'opad', `prawdopodobieństwo opadu ${w.precipProb}%`);
  // Opad z depeszy METAR: znamy klasę natężenia, nie ilość (rate = dolna granica klasy).
  if (w.rain) {
    const lv = w.rain.rate >= th.precipNogo ? 2 : w.rain.rate >= th.precipWarn ? 1 : 0;
    if (lv) add(lv, 'opad', w.rain.text);
  }
  if (w.near) add(1, w.near.param, w.near.text);
  if (STORM.has(w.code)) add(2, 'burza', WMO_PL[w.code]);
  if (SNOW.has(w.code)) add(2, 'śnieg', WMO_PL[w.code]);
  if (FREEZING.has(w.code)) add(2, 'oblodzenie', WMO_PL[w.code]);
  if (FOG.has(w.code)) add(2, 'mgła', WMO_PL[w.code]);

  // Widzialność
  if (w.vis != null) {
    if (w.vis < th.visNogo) add(2, 'widzialność', `widzialność ${fmtVis(w.vis)} (< ${fmtVis(th.visNogo)})`);
    else if (w.vis < th.visWarn) add(1, 'widzialność', `widzialność ${fmtVis(w.vis)}`);
  }

  // Temperatura
  if (w.temp != null) {
    if (w.temp <= th.tempMinNogo) add(2, 'temperatura', `temperatura ${w.temp.toFixed(1)}°C (≤ ${th.tempMinNogo})`);
    else if (w.temp <= th.tempMinWarn) add(1, 'temperatura', `temperatura ${w.temp.toFixed(1)}°C – baterie`);
    if (w.temp >= th.tempMaxNogo) add(2, 'temperatura', `temperatura ${w.temp.toFixed(1)}°C (≥ ${th.tempMaxNogo})`);
    else if (w.temp >= th.tempMaxWarn) add(1, 'temperatura', `temperatura ${w.temp.toFixed(1)}°C – przegrzanie`);
  }

  // Punkt rosy: kondensacja / oblodzenie
  // Przy wyłączonej wilgotności sama kondensacja jest tylko informacją (poziom 0), oblodzenie ocenia się zawsze.
  const sp = spreadState(w.temp, w.dew, th), humOff = th.humOn === false;
  if (sp?.level) add(humOff && sp.level === 1 ? 0 : sp.level, sp.level === 2 ? 'oblodzenie' : 'kondensacja', `T–Td ${sp.spread.toFixed(1)}°C ${sp.cold ? `przy ${w.temp.toFixed(1)}°C – ` : '– '}${sp.label}`);

  // Mapa oblodzenia IMGW dla 0–450 m: warstwa jest dużo grubsza niż lot, więc tylko ostrzega.
  // icingOn = false: poprzedni model oceny, bez prognozy IMGW.
  if (th.icingOn !== false && w.icing >= ICING_WARN) add(1, 'oblodzenie', `oblodzenie ${icingName(w.icing)} w warstwie do 450 m, ryzyko ${icingRange(w.icing)} (IMGW)`);

  // Wilgotność
  const icy = w.temp != null && Math.round(w.temp * 10) / 10 <= th.icingTemp;
  if (w.hum != null && (!humOff || icy)) {
    const lv = w.hum >= th.humNogo ? 2 : w.hum >= th.humWarn ? 1 : 0, text = w.humCalc ? `wilgotność ok. ${Math.round(w.hum)}% (z T i Td)` : `wilgotność ${Math.round(w.hum)}%`;
    if (lv) add(lv, ...(humOff ? ['oblodzenie', `${text} przy ${w.temp.toFixed(1)}°C – ryzyko oblodzenia`] : ['wilgotność', text]));
  }

  // Noc (informacyjnie lub WARUNKOWO)
  if (w.isDay === 0) add(th.nightIsWarn ? 1 : 0, 'noc', 'noc – wymagane oświetlenie / zgoda na loty nocne');

  const level = reasons.reduce((m, r) => Math.max(m, r.level), 0);
  reasons.sort((a, b) => b.level - a.level);
  return { level, reasons, wind, gust };
}

export function fmtVis(m) {
  return m >= 1000 ? (m / 1000).toFixed(m >= 10000 ? 0 : 1) + ' km' : Math.round(m) + ' m';
}

// Pomiar przy ziemi + kształt profilu z modelu -> wiatr na 80/120 m.
export function obsWithProfile(o, mh) {
  const r = { ...o };
  if (o.wind10 != null && mh && mh.wind10 > 0.3) {
    r.wind80 = o.wind10 * (mh.wind80 / mh.wind10);
    r.wind120 = o.wind10 * (mh.wind120 / mh.wind10);
  }
  return r;
}

// Zamiana odpowiedzi Open-Meteo na tablicę godzin.
export function omToHours(om) {
  const h = om.hourly; if (!h || !h.time) return [];
  return h.time.map((t, i) => ({
    time: t,
    temp: h.temperature_2m?.[i], hum: h.relative_humidity_2m?.[i], dew: h.dew_point_2m?.[i],
    precip: h.precipitation?.[i], precipProb: h.precipitation_probability?.[i],
    code: h.weather_code?.[i], vis: h.visibility?.[i], cloud: h.cloud_cover?.[i], cloudLow: h.cloud_cover_low?.[i],
    wind10: h.wind_speed_10m?.[i], wind80: h.wind_speed_80m?.[i], wind120: h.wind_speed_120m?.[i],
    dir10: h.wind_direction_10m?.[i], dir120: h.wind_direction_120m?.[i],
    gust10: h.wind_gusts_10m?.[i], isDay: h.is_day?.[i]
  }));
}

export function haversine(lat1, lon1, lat2, lon2) {
  const R = 6371, r = Math.PI / 180;
  const a = Math.sin((lat2 - lat1) * r / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin((lon2 - lon1) * r / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export function nearest(list, lat, lon, n = 3) {
  return list.map(s => ({ ...s, dist: haversine(lat, lon, s.lat, s.lon) }))
    .sort((a, b) => a.dist - b.dist).slice(0, n);
}
