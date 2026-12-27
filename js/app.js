import { APP_VERSION, AIRPORTS, EPPT, DEFAULT_THRESHOLDS, IMGW_ATTRIBUTION, IMGW_SYNOP } from './config.js';
import { assess, spreadState, omToHours, windProfile, summarize, LEVEL_NAME, WMO_PL, fmtVis, nearest, haversine } from './assess.js';
import { newestMetars } from './metar.js';
import * as src from './sources.js';
import * as store from './store.js';
import * as sync from './sync.js';
import { initNotify } from './notify.js';

const $ = id => document.getElementById(id);
const TZ = 'Europe/Warsaw';
const S = { settings: store.getSettings(), hubsAll: store.getHubs(), hubs: [], loc: null, hours: [], daily: null, latest: null, obs: [], hubLv: {}, hist: null };
const setHubs = all => { S.hubsAll = all; S.hubs = all.filter(h => !h.del); };
setHubs(S.hubsAll);

// ---------- czas ----------
const fmtParts = new Intl.DateTimeFormat('sv-SE', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
const warsaw = (d = new Date()) => fmtParts.format(d).replace(' ', 'T');           // "YYYY-MM-DDTHH:mm"
const hourKey = s => s.slice(0, 13);                                               // "YYYY-MM-DDTHH"
const DOW = ['nd', 'pn', 'wt', 'śr', 'cz', 'pt', 'sb'];
const dayLabel = s => { const d = new Date(s.slice(0, 10) + 'T12:00'); return `${DOW[d.getDay()]} ${s.slice(8, 10)}.${s.slice(5, 7)}`; };
const hh = s => s.slice(11, 16);
const ago = iso => { if (!iso) return ''; const m = Math.round((Date.now() - new Date(iso)) / 60000); return m < 60 ? `${m} min temu` : `${Math.round(m / 60)} h temu`; };
const f1 = v => v == null || Number.isNaN(v) ? '–' : (+v).toFixed(1);
const f0 = v => v == null || Number.isNaN(v) ? '–' : Math.round(v);
const pill = lv => `<span class="pill lv${lv}">${LEVEL_NAME[lv]}</span>`;
// Stacja opadowa bez opadu nie świadczy o warunkach LOTNYCH – pokazuje tylko, że nie pada.
const obsPill = (o, lv) => o.rainOnly && !lv ? '<span class="muted">nie pada</span>' : pill(lv);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- mapa ----------
let map, marker, hubLayer;
function initMap() {
  map = L.map('map', { zoomControl: true }).setView([51.8, 19.0], 7);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenStreetMap' }).addTo(map);
  for (const a of AIRPORTS)
    L.circleMarker([a.lat, a.lon], { radius: 4, color: '#2563eb', weight: 1, fillOpacity: .6 }).bindTooltip(`${a.icao} ${a.name}`).addTo(map);
  L.circleMarker([EPPT.lat, EPPT.lon], { radius: 5, color: '#7c3aed', weight: 1, fillOpacity: .7 }).bindTooltip(`${EPPT.icao} ${EPPT.name} – stacja pogodowa`).addTo(map);
  hubLayer = L.layerGroup().addTo(map);
  map.on('click', e => setLoc({ name: `Punkt ${e.latlng.lat.toFixed(4)}, ${e.latlng.lng.toFixed(4)}`, lat: e.latlng.lat, lon: e.latlng.lng }));
}
function drawHubs() {
  hubLayer.clearLayers();
  for (const h of S.hubs) {
    const lv = S.hubLv[h.id];
    const col = lv == null ? '#64748b' : ['#16a34a', '#d97706', '#dc2626'][lv];
    L.circleMarker([h.lat, h.lon], { radius: 9, color: '#fff', weight: 2, fillColor: col, fillOpacity: 1 })
      .bindTooltip(esc(h.name)).on('click', () => setLoc(h)).addTo(hubLayer);
  }
  $('hubs').innerHTML = S.hubs.map(h => {
    const lv = S.hubLv[h.id];
    const col = lv == null ? '' : `style="background:${['#16a34a', '#d97706', '#dc2626'][lv]}"`;
    return `<button data-hub="${h.id}"><span class="dot" ${col}></span>${esc(h.name)}</button>`;
  }).join('');
  $('hubs').querySelectorAll('button').forEach(b => b.onclick = () => setLoc(S.hubs.find(h => h.id === b.dataset.hub)));
}

// ---------- lokalizacja i ładowanie ----------
function setLoc(loc) {
  S.loc = { name: loc.name, lat: +loc.lat, lon: +loc.lon, id: loc.id };
  store.saveLoc(S.loc);
  $('locName').textContent = S.loc.name;
  const ap = nearest(AIRPORTS, S.loc.lat, S.loc.lon, 1)[0];
  $('coords').textContent = `${S.loc.lat.toFixed(4)}, ${S.loc.lon.toFixed(4)} · najbliższe lotnisko ${ap.icao} (${f0(ap.dist)} km)`;
  if (marker) marker.setLatLng([S.loc.lat, S.loc.lon]); else marker = L.marker([S.loc.lat, S.loc.lon]).addTo(map);
  map.setView([S.loc.lat, S.loc.lon], Math.max(map.getZoom(), 9));
  load();
}

let loadSeq = 0;
async function load(manual = false) {
  const { lat, lon } = S.loc, seq = ++loadSeq, repo = S.settings.repo;
  $('topVerdict').textContent = '…'; $('topVerdict').className = 'verdict';
  const [fc, collected, metars, tafs, synop, meteo] = await Promise.allSettled([
    src.fetchForecast(lat, lon, S.settings.model),
    src.fetchCollectedLatest(repo, store.getToken()),
    src.fetchMetars(),
    src.fetchTafs(),
    src.fetchImgwSynop(lat, lon, 2),
    src.fetchImgwMeteo(lat, lon, 2),
    syncAll()
  ]);
  if (seq !== loadSeq) return; // w międzyczasie wybrano inne miejsce
  if (fc.status === 'fulfilled') {
    S.hours = omToHours(fc.value); S.daily = fc.value.daily;
    store.saveLastForecast({ loc: S.loc, fc: fc.value, at: new Date().toISOString() });
    $('offline').classList.add('hidden');
  } else {
    const last = store.getLastForecast();
    if (last && haversine(last.loc.lat, last.loc.lon, lat, lon) < 1) { S.hours = omToHours(last.fc); S.daily = last.fc.daily; }
    $('offline').classList.remove('hidden');
  }
  const val = r => r.status === 'fulfilled' ? r.value : null;
  if (val(collected) && !(S.collected?.t > collected.value.t)) S.collected = collected.value;
  S.live = { metars: val(metars) || [], tafs: val(tafs) || [], synop: val(synop) || [], meteo: val(meteo) || [] };
  S.errs = [];
  if (fc.status === 'rejected') S.errs.push('Open-Meteo: ' + fc.reason.message);
  if (!S.live.metars.length && !S.collected?.metar) S.errs.push('METAR: ' + (metars.reason?.message || 'brak'));
  if (!S.live.synop.length && !S.live.meteo.length && !S.collected?.synop) S.errs.push('IMGW: ' + (meteo.reason?.message || 'brak'));
  buildObs();
  renderAll();
  loadHubs();
  freshenCollected(manual);
  checkVersion();
}

// Pomiary: METAR i IMGW bezpośrednio ze źródeł, dane zbieracza jako zapas; stacja Piotrków tylko ze zbieracza.
function buildObs() {
  const { lat, lon } = S.loc, c = S.collected, L = S.live;
  S.latest = { ...(c || {}), metar: newestMetars(L.metars, c?.metar || []), taf: L.tafs.length ? L.tafs : c?.taf || [] };
  S.obs = [...src.piotrkowNear(S.latest, lat, lon), ...src.nearestMetars(S.latest, lat, lon, 3),
    ...(L.synop.length ? L.synop : nearestFrom((c?.synop || []).map(src.synopToObs), lat, lon, 2)),
    ...(L.meteo.length ? L.meteo : src.pickMeteo(c?.meteo || [], lat, lon))];
}

// Stacja Piotrków nie jest dostępna z przeglądarki (HTTP bez CORS). Gdy odczyt jest stary, aplikacja z kluczem
// sama uruchamia zbieracz na GitHubie i czeka na wynik (ok. minuty).
let collecting = false;
async function freshenCollected(manual) {
  const msg = (t, c = 'muted') => { $('collectStatus').textContent = t; $('collectStatus').className = 'small ' + c; };
  const token = store.getToken(), repo = S.settings.repo, before = S.collected?.t || '';
  const age = before ? (Date.now() - new Date(before)) / 60000 : Infinity;
  if (collecting) return;
  if (age < (manual ? 3 : 9)) return msg('');
  if (!token) return msg(age > 30 ? `Stacja Piotrków: ostatni odczyt ${before ? ago(before) : 'nieznany'}. Aby aplikacja sama pobierała świeży, wklej w tej przeglądarce klucz GitHub w Ustawieniach.` : '', 'c1');
  if (Date.now() - store.getLastCollect() < 3 * 60000) return;
  collecting = true; store.saveLastCollect(Date.now()); msg('Pobieram świeży odczyt stacji Piotrków, potrwa ok. minuty…');
  try {
    await src.requestCollect(repo, token);
    for (const s of [25, 10, 10, 15, 20, 30, 40]) {
      await new Promise(r => setTimeout(r, s * 1000));
      const c = await src.fetchCollectedLatest(repo, token).catch(() => null);
      if (c && c.t > before) { S.collected = c; buildObs(); renderAll(); loadHubs(); msg(''); return; }
    }
    msg('Zbieracz na GitHubie nie odpowiedział w 2,5 minuty. Spróbuję ponownie przy odświeżeniu.', 'c1');
  } catch (e) { msg(`Nie udało się pobrać świeżego odczytu stacji Piotrków: ${e.message}.`, 'c1'); }
  finally { collecting = false; }
}

// Otwarta karta lub aplikacja w Docku potrafi działać dniami na starej wersji: sprawdzamy i przeładowujemy.
async function checkVersion() {
  try {
    const v = /APP_VERSION = '([^']+)'/.exec(await (await fetch('js/config.js', { cache: 'no-store' })).text())?.[1];
    if (!v || v === APP_VERSION) return;
    $('update').classList.remove('hidden');
    const busy = thDirty || S.hist || collecting || $('repDlg').open || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
    if (!busy && sessionStorage.getItem('sfp.reload') !== v) { sessionStorage.setItem('sfp.reload', v); location.reload(); }
  } catch { /* offline */ }
}

function nearestFrom(list, lat, lon, n) {
  return list.map(o => {
    if (o.lat == null) { const st = SYNOP_BY_ID.get(+o.id); if (src.synopMatches(st, o.station)) return { ...o, lat: st.lat, lon: st.lon }; }
    return o;
  }).filter(o => o.lat != null).map(o => ({ ...o, dist: haversine(lat, lon, o.lat, o.lon) }))
    .sort((a, b) => a.dist - b.dist).slice(0, n);
}
const SYNOP_BY_ID = new Map(IMGW_SYNOP.map(s => [s.id, s]));

async function loadHubs() {
  for (const h of S.hubs) {
    try {
      const fc = h.id === S.loc.id ? null : await src.fetchForecast(h.lat, h.lon, S.settings.model);
      const hours = fc ? omToHours(fc) : S.hours;
      const cur = currentHour(hours);
      const obs = fc ? [...src.piotrkowNear(S.latest, h.lat, h.lon), ...src.nearestMetars(S.latest, h.lat, h.lon, 3)] : S.obs;
      if (cur) S.hubLv[h.id] = Math.max(...[cur, ...freshObs(obs).map(o => obsWithProfile(o, cur))].map(w => assess(w, S.settings.thresholds, S.settings.altitude).level));
    } catch { /* pomijamy */ }
  }
  drawHubs();
}

const currentHour = hours => { const k = hourKey(warsaw()); return hours.find(h => hourKey(h.time) === k); };
const futureHours = (n = 72) => { const k = hourKey(warsaw()); const i = S.hours.findIndex(h => hourKey(h.time) === k); return i < 0 ? [] : S.hours.slice(i, i + n); };

// Pomiary liczone do werdyktu: ≤ 40 km i nie starsze niż 90 min.
const freshObs = obs => obs.filter(o => o.dist <= 40 && o.time && Date.now() - new Date(o.time) < 90 * 60000);

// Pomiar przy ziemi + kształt profilu z modelu -> wiatr na 80/120 m.
function obsWithProfile(o, mh) {
  const r = { ...o };
  if (o.wind10 != null && mh && mh.wind10 > 0.3) {
    r.wind80 = o.wind10 * (mh.wind80 / mh.wind10);
    r.wind120 = o.wind10 * (mh.wind120 / mh.wind10);
  }
  return r;
}

// ---------- render ----------
function renderAll() { renderNow(); renderForecast(); drawHubs(); }

// Kafel T–Td: najgorszy przypadek z modelu i świeżych pomiarów (alarm > ocena > najmniejsza różnica).
function spreadTile(cur, fresh, th) {
  const all = [{ n: 'model', temp: cur.temp, dew: cur.dew }, ...fresh.map(o => ({ n: `${o.station}, pomiar`, temp: o.temp, dew: o.dew }))]
    .map(x => ({ ...x, s: spreadState(x.temp, x.dew, th) })).filter(x => x.s)
    .sort((a, b) => b.s.alarm - a.s.alarm || b.s.level - a.s.level || a.s.spread - b.s.spread);
  if (!all.length) return '';
  const [w, ...rest] = all;
  return `<div class="spread ${w.s.alarm ? 'alarm' : 'sp' + w.s.level}" ${w.s.alarm ? 'role="alert"' : ''}>
    <div class="spv"><span>T–Td</span><b>${f1(w.s.spread)}°</b></div>
    <div class="spi"><strong>${esc(w.s.label)}</strong>
      <span>temperatura <b>${f1(w.temp)}°</b> · punkt rosy <b>${f1(w.dew)}°</b> (${esc(w.n)})</span>
      ${rest.length ? `<span class="small">${rest.map(x => `${esc(x.n)}: ${f1(x.s.spread)}°`).join(' · ')}</span>` : ''}</div></div>`;
}
const spreadCell = (t, d) => { const s = spreadState(t, d, S.settings.thresholds); return s ? `<td class="${s.alarm ? 'alarm' : 'sc' + s.level}">${f1(s.spread)}</td>` : '<td>–</td>'; };

function renderNow() {
  const th = S.settings.thresholds, alt = S.settings.altitude;
  const cur = currentHour(S.hours);
  $('alt').value = alt; $('altVal').textContent = alt;
  if (!cur) { $('nowCard').innerHTML = '<p>Brak danych prognozy.</p>'; return; }

  // werdykt łączny: model + najbliższe pomiary (≤ 40 km, świeże ≤ 90 min)
  const a = assess(cur, th, alt);
  const fresh = freshObs(S.obs);
  const obsA = fresh.map(o => ({ o, a: assess(obsWithProfile(o, cur), th, alt) }));
  const worstObs = obsA.reduce((m, x) => Math.max(m, x.a.level), 0);
  const level = Math.max(a.level, worstObs);
  $('topVerdict').textContent = LEVEL_NAME[level]; $('topVerdict').className = 'verdict lv' + level;

  const obsReasons = obsA.filter(x => x.a.level > 0).flatMap(x => x.a.reasons.filter(r => r.level > 0).map(r => `${x.o.station}: ${r.text}`));
  const sun = S.daily ? `wschód ${hh(S.daily.sunrise[1] || S.daily.sunrise[0])}, zachód ${hh(S.daily.sunset[1] || S.daily.sunset[0])}` : '';
  $('nowCard').innerHTML = `
    <div class="big lv${level}">${LEVEL_NAME[level]}</div>
    <span class="muted small">&nbsp; ${hh(cur.time)}, do ${alt} m · ${esc(WMO_PL[cur.code] || '')}</span>
    ${spreadTile(cur, fresh, th)}
    <ul class="reasons">${a.reasons.map(r => `<li class="${r.level ? 'c' + r.level : 'muted'}">${esc(r.text)} <span class="muted small">(model)</span></li>`).join('')}
      ${obsReasons.map(t => `<li class="c2">${esc(t)} <span class="muted small">(pomiar)</span></li>`).join('')}
      ${!a.reasons.length && !obsReasons.length ? '<li class="c0">brak ograniczeń</li>' : ''}</ul>
    <div class="kv">
      <div><b>${f1(a.wind)}</b><span>wiatr maks. 0–${alt} m [m/s]</span></div>
      <div><b>${f1(a.gust)}</b><span>porywy [m/s]</span></div>
      <div><b>${f0(cur.hum)}%</b><span>wilgotność</span></div>
      <div><b>${f1(cur.precip)}</b><span>opad mm/h (${f0(cur.precipProb)}%)</span></div>
      <div><b>${cur.vis != null ? fmtVis(cur.vis) : '–'}</b><span>widzialność</span></div>
      <div><b>${f0(cur.cloudLow)}%</b><span>chmury niskie</span></div>
    </div>
    <p class="muted small">${sun}</p>`;

  // profil wiatru
  const prof = windProfile(cur.wind10, cur.wind80, cur.wind120, cur.gust10);
  const max = Math.max(th.gustNogo, ...prof.map(p => p.gust || p.wind || 0)) * 1.05;
  $('profile').innerHTML = '<div class="prof">' + prof.slice().reverse().map(p => {
    const lv = p.wind >= th.windNogo || p.gust >= th.gustNogo ? 2 : p.wind >= th.windWarn || p.gust >= th.gustWarn ? 1 : 0;
    const col = ['var(--go)', 'var(--warn)', 'var(--nogo)'][lv];
    return `<span class="${p.h === alt ? 'cur' : ''}">${p.h} m</span>
      <div class="bar"><i style="width:${100 * p.wind / max}%;background:${col}"></i>${p.gust ? `<u style="left:${100 * p.gust / max}%"></u>` : ''}</div>
      <span>${f1(p.wind)} / ${f1(p.gust)}</span>`;
  }).join('') + '</div><p class="muted small">Słupek = wiatr średni, kreska = poryw [m/s]. 10/80/120 m z modelu, pośrednie interpolowane.</p>';

  // 12 h
  $('next12').innerHTML = futureHours(12).map(h => {
    const x = assess(h, th, alt);
    return `<div class="bg${x.level}" title="${esc(x.reasons.map(r => r.text).join('\n'))}"><b>${hh(h.time)}</b><br>${f1(x.wind)}<br>${f0(h.temp)}°${spreadState(h.temp, h.dew, th)?.alarm ? '<br><span class="alarm">T–Td</span>' : ''}</div>`;
  }).join('');

  // pomiary
  const rows = S.obs.map(o => {
    const x = assess(obsWithProfile(o, cur), th, alt);
    return `<tr><td class="l">${esc(o.source)}</td><td class="l">${esc(o.station)}${o.name && o.name !== o.station ? ' ' + esc(o.name) : ''}</td><td>${f0(o.dist)} km</td>
      <td>${o.time ? ago(o.time) : '–'}</td><td>${f1(o.temp)}</td><td>${f1(o.dew)}</td>${spreadCell(o.temp, o.dew)}<td>${f0(o.hum)}</td>
      <td>${f1(o.wind10)}</td><td>${f1(o.gust10)}</td><td>${o.precip10min != null ? f1(o.precip10min) + ' mm' : '–'}</td><td>${o.vis != null ? fmtVis(o.vis) : '–'}</td>
      <td class="l">${esc((o.wx || []).join(' '))}</td><td>${obsPill(o, x.level)}</td></tr>`;
  }).join('');
  $('obs').innerHTML = rows ? `<div class="scroll"><table class="tbl"><tr><th>Źródło</th><th>Stacja</th><th>Odl.</th><th>Czas</th><th>T °C</th><th>Td °C</th><th>T–Td</th><th>RH %</th><th>Wiatr</th><th>Poryw</th><th>Opad 10 min</th><th>Widz.</th><th>Zjawiska</th><th>Ocena</th></tr>${rows}</table></div>` : '<p class="muted">Brak pomiarów.</p>';
  const metarRaw = S.obs.filter(o => o.raw).map(o => esc(o.raw)).join('<br>');
  const pkNear = haversine(S.loc.lat, S.loc.lon, EPPT.lat, EPPT.lon) <= EPPT.maxKm;
  const pkMissing = pkNear && S.latest && !S.obs.some(o => o.station === EPPT.icao);
  $('obsNote').innerHTML = (metarRaw ? `<div class="mono">${metarRaw}</div>` : '') +
    (pkMissing ? `<p class="c1">Stacja lotniska Piotrków: brak pomiarów${S.latest.piotrkow?.error ? ' (' + esc(S.latest.piotrkow.error) + ')' : ''}.</p>` : '') +
    `<p>Wiatr w m/s. Ocena pomiaru: wiatr przy ziemi przeskalowany kształtem profilu z modelu. ${IMGW_ATTRIBUTION}.` +
    ` METAR/TAF: MET Norway.${S.collected ? ` Stacja Piotrków odczytana ${ago(S.collected.t)}.` : ''}</p>` +
    (S.errs.length ? `<p class="c1">Nie udało się: ${esc(S.errs.join('; '))}</p>` : '');
  $('taf').innerHTML = src.nearestTafs(S.latest, S.loc.lat, S.loc.lon, 2).map(t => esc(t.raw)).join('\n\n') || '<span class="muted">brak</span>';
}

function renderForecast() {
  const th = S.settings.thresholds, alt = S.settings.altitude;
  const hrs = futureHours(72).map(h => ({ ...h, a: assess(h, th, alt) }));
  $('fcStrip').innerHTML = hrs.map(h => `<div class="lv${h.a.level}" title="${dayLabel(h.time)} ${hh(h.time)} ${LEVEL_NAME[h.a.level]}"></div>`).join('');
  // okna
  const win = []; let cur = null;
  for (const h of hrs) {
    if (h.a.level === 0) { if (!cur) cur = { from: h.time, to: h.time, n: 0 }; cur.to = h.time; cur.n++; }
    else if (cur) { win.push(cur); cur = null; }
  }
  if (cur) win.push(cur);
  $('windows').innerHTML = win.length ? win.map(w => `<span class="pill lv0">${dayLabel(w.from)} ${hh(w.from)}–${hh(w.to).replace(/:00/, ':59')} (${w.n} h)</span>`).join(' ') : '<span class="c2">Brak okien LOTNYCH w najbliższych 72 h.</span>';

  let html = `<tr><th>Godz.</th><th>Ocena</th><th>W 10 m</th><th>W 80 m</th><th>W 120 m</th><th>Poryw</th><th>Kier.</th><th>T °C</th><th>Td °C</th><th>T–Td</th><th>RH %</th><th>Opad</th><th>%</th><th>Widz.</th><th>Pogoda / przyczyny</th></tr>`;
  let day = '';
  for (const h of hrs) {
    const d = h.time.slice(0, 10);
    if (d !== day) { day = d; html += `<tr class="day"><td colspan="15">${dayLabel(h.time)}</td></tr>`; }
    html += `<tr class="bg${h.a.level}"><td>${hh(h.time)}</td><td>${pill(h.a.level)}</td><td>${f1(h.wind10)}</td><td>${f1(h.wind80)}</td><td>${f1(h.wind120)}</td>
      <td>${f1(h.gust10)}</td><td>${f0(h.dir10)}°</td><td>${f1(h.temp)}</td><td>${f1(h.dew)}</td>${spreadCell(h.temp, h.dew)}<td>${f0(h.hum)}</td>
      <td>${f1(h.precip)}</td><td>${f0(h.precipProb)}</td><td>${h.vis != null ? fmtVis(h.vis) : '–'}</td>
      <td class="l">${esc(WMO_PL[h.code] || '')}${h.a.reasons.filter(r => r.level > 0).length ? ' · ' + esc(h.a.reasons.filter(r => r.level > 0).map(r => r.param).join(', ')) : ''}</td></tr>`;
  }
  $('fcTable').innerHTML = html;
}

// ---------- historia ----------
function setRange(from, to) { $('hFrom').value = from; $('hTo').value = to; }
function presetNight() {
  const now = warsaw(); const today = now.slice(0, 10);
  const y = new Date(today + 'T12:00'); y.setDate(y.getDate() - 1);
  const yd = y.toISOString().slice(0, 10);
  setRange(`${yd}T20:00`, `${today}T06:00`);
}
function presetYesterday() {
  const today = warsaw().slice(0, 10);
  const y = new Date(today + 'T12:00'); y.setDate(y.getDate() - 1);
  const yd = y.toISOString().slice(0, 10);
  setRange(`${yd}T00:00`, `${yd}T23:59`);
}

async function runHistory() {
  const from = $('hFrom').value, to = $('hTo').value;
  if (!from || !to || from > to) { $('histOut').innerHTML = '<div class="card c2">Podaj poprawny zakres.</div>'; return; }
  const th = S.settings.thresholds, alt = S.settings.altitude, { lat, lon } = S.loc;
  $('histOut').innerHTML = '<div class="card">Pobieram…</div>';
  let model = null, modelErr = null;
  try {
    const om = await src.fetchHistory(lat, lon, from.slice(0, 10), to.slice(0, 10), S.settings.model);
    const hrs = omToHours(om).filter(h => hourKey(h.time) >= hourKey(from) && hourKey(h.time) <= hourKey(to));
    model = summarize(hrs, th, alt);
  } catch (e) { modelErr = e.message; }

  // archiwum pomiarów z GitHuba (pliki dzienne w UTC)
  const days = new Set();
  const fUtc = new Date(from), tUtc = new Date(to);
  for (let d = new Date(fUtc.getTime() - 864e5); d <= new Date(tUtc.getTime() + 864e5); d = new Date(d.getTime() + 864e5)) days.add(d.toISOString().slice(0, 10));
  const snaps = (await Promise.allSettled([...days].map(d => src.fetchCollectedDay(S.settings.repo, d))))
    .flatMap(r => r.status === 'fulfilled' ? r.value : []);
  // METAR z archiwum IEM: dostępny dla każdego dnia, niezależnie od zbieracza
  const near = nearest(AIRPORTS, lat, lon, 4).filter(a => a.dist <= 80), dl = [...days].sort();
  const arch = near.length ? await src.fetchMetarHistory(near.map(a => a.icao), dl[0], dl.at(-1)).catch(() => []) : [];
  const best = new Set(near.filter(a => arch.some(m => m.icaoId === a.icao)).slice(0, 2).map(a => a.icao));
  snaps.push(...arch.filter(m => best.has(m.icaoId)).map(m => ({ metar: [m] })));
  const seen = new Set(), obs = [];
  for (const sn of snaps) {
    const list = [...src.piotrkowNear(sn, lat, lon), ...src.nearestMetars(sn, lat, lon, 2),
      ...nearestFrom((sn.synop || []).map(src.synopToObs), lat, lon, 1),
      ...src.pickMeteo(sn.meteo || [], lat, lon, 1, Date.parse(sn.t))];
    for (const o of list) {
      if (!o.time || o.dist > (o.source === 'METAR' ? 80 : 50)) continue;
      const lt = warsaw(new Date(o.time));
      if (lt < from || lt > to) continue;
      const k = o.source + o.station + Date.parse(o.time); if (seen.has(k)) continue; seen.add(k);
      const mh = model?.res.find(h => hourKey(h.time) === hourKey(lt));
      obs.push({ ...o, lt, a: assess(obsWithProfile(o, mh), th, alt) });
    }
  }
  obs.sort((a, b) => a.lt.localeCompare(b.lt) || a.source.localeCompare(b.source));
  const obsCnt = [0, 0, 0]; const rated = obs.filter(o => !o.rainOnly || o.a.level); rated.forEach(o => obsCnt[o.a.level]++);

  // wniosek
  const n = model ? model.res.length : 0;
  const pNogo = n ? model.cnt[2] / n : 0, pGo = n ? model.cnt[0] / n : 0;
  let concl;
  if (!n) concl = 'Brak danych modelowych dla tego okresu.';
  else if (pNogo >= .5 || (rated.length && obsCnt[2] / rated.length >= .5)) concl = 'Warunki w przeważającej części NIELOTNE – zgłoszenie „brak warunków” jest uzasadnione.';
  else if (pGo === 1 && !obsCnt[2] && !obsCnt[1]) concl = 'Przez cały okres warunki LOTNE – brak podstaw do odwołania lotów z powodu pogody.';
  else concl = 'Warunki zmienne – część godzin pozwalała na lot. Sprawdź tabelę godzinową.';

  const why = model ? Object.entries(model.why).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} (${v} h)`).join(', ') : '';
  S.hist = { from, to, alt, model, obsCnt, obsN: rated.length, concl, why };

  $('histOut').innerHTML = `
    <div class="card">
      <h3>${esc(S.loc.name)} · ${from.replace('T', ' ')} – ${to.replace('T', ' ')} · do ${alt} m</h3>
      ${model ? `<p>Model (godziny): ${pill(0)} ${model.cnt[0]} &nbsp; ${pill(1)} ${model.cnt[1]} &nbsp; ${pill(2)} ${model.cnt[2]}</p>` : `<p class="c1">Model: ${esc(modelErr)}</p>`}
      <p>Pomiary (${rated.length}): ${pill(0)} ${obsCnt[0]} &nbsp; ${pill(1)} ${obsCnt[1]} &nbsp; ${pill(2)} ${obsCnt[2]}
        ${!obs.length ? '<span class="muted small"> – brak archiwum pomiarów z tego okresu</span>' : ''}</p>
      ${why ? `<p>Główne przyczyny: ${esc(why)}</p>` : ''}
      <p><b>${esc(concl)}</b></p>
      <div class="form"><button class="primary" id="hSave">Zapisz jako weryfikację raportu pilota</button><button class="ghost" id="hCsv">CSV godzinowe</button></div>
    </div>
    ${model ? `<div class="card scroll"><h3>Model godzinowo</h3><table class="tbl"><tr><th>Godz.</th><th>Ocena</th><th>Wiatr 0–${alt} m</th><th>Poryw</th><th>T</th><th>Td</th><th>T–Td</th><th>RH</th><th>Opad</th><th>Widz.</th><th>Przyczyny</th></tr>
      ${model.res.map(h => `<tr class="bg${h.a.level}"><td>${dayLabel(h.time)} ${hh(h.time)}</td><td>${pill(h.a.level)}</td><td>${f1(h.a.wind)}</td><td>${f1(h.a.gust)}</td><td>${f1(h.temp)}</td><td>${f1(h.dew)}</td>${spreadCell(h.temp, h.dew)}<td>${f0(h.hum)}</td><td>${f1(h.precip)}</td><td>${h.vis != null ? fmtVis(h.vis) : '–'}</td><td class="l">${esc(h.a.reasons.filter(r => r.level > 0).map(r => r.text).join('; '))}</td></tr>`).join('')}</table></div>` : ''}
    ${obs.length ? `<div class="card scroll"><h3>Pomiary z archiwum</h3><table class="tbl"><tr><th>Czas</th><th>Źródło</th><th>Stacja</th><th>Odl.</th><th>T</th><th>Td</th><th>T–Td</th><th>Wiatr</th><th>Poryw</th><th>Opad 10 min</th><th>Widz.</th><th>Ocena</th><th>Przyczyny / METAR</th></tr>
      ${obs.map(o => `<tr class="bg${o.a.level}"><td>${o.lt.replace('T', ' ')}</td><td class="l">${esc(o.source)}</td><td class="l">${esc(o.station)}</td><td>${f0(o.dist)}</td><td>${f1(o.temp)}</td><td>${f1(o.dew)}</td>${spreadCell(o.temp, o.dew)}<td>${f1(o.wind10)}</td><td>${f1(o.gust10)}</td><td>${o.precip10min != null ? f1(o.precip10min) : '–'}</td><td>${o.vis != null ? fmtVis(o.vis) : '–'}</td><td>${obsPill(o, o.a.level)}</td><td class="l small">${esc(o.a.reasons.filter(r => r.level > 0).map(r => r.text).join('; '))}${o.raw ? '<br><span class="mono">' + esc(o.raw) + '</span>' : ''}</td></tr>`).join('')}</table></div>` : ''}`;
  $('hSave').onclick = () => $('repDlg').showModal();
  $('hCsv').onclick = () => model && store.download(`historia_${from.slice(0, 10)}.csv`, store.toCSV(model.res.map(h => ({
    czas: h.time, ocena: LEVEL_NAME[h.a.level], wiatr_warstwa: f1(h.a.wind), poryw: f1(h.a.gust), wiatr10: h.wind10, wiatr80: h.wind80, wiatr120: h.wind120,
    temp: h.temp, punkt_rosy: h.dew, wilgotnosc: h.hum, opad: h.precip, widzialnosc: h.vis, przyczyny: h.a.reasons.filter(r => r.level > 0).map(r => r.text).join('; ')
  }))));
}

async function saveReport() {
  const h = S.hist; if (!h) return;
  await store.addReport({
    pilot: $('rPilot').value, zgloszenie: $('rClaim').value, uwagi: $('rNote').value,
    lokalizacja: S.loc.name, lat: S.loc.lat.toFixed(4), lon: S.loc.lon.toFixed(4), od: h.from, do: h.to, wysokosc: h.alt,
    model_lotne: h.model?.cnt[0] ?? '', model_warunkowo: h.model?.cnt[1] ?? '', model_nielotne: h.model?.cnt[2] ?? '',
    pomiary: h.obsN, pomiary_nielotne: h.obsCnt[2], przyczyny: h.why, wniosek: h.concl
  });
  $('rPilot').value = ''; $('rNote').value = '';
  renderReports();
  document.querySelector('[data-tab=rep]').click();
}

async function renderReports() {
  const rows = (await store.listReports()).reverse();
  $('repList').innerHTML = rows.length ? `<div class="scroll"><table class="tbl"><tr><th>Zapisano</th><th>Pilot</th><th>Zgłoszenie</th><th>Lokalizacja</th><th>Okres</th><th>Model L/W/N</th><th>Wniosek</th><th></th></tr>
    ${rows.map(r => `<tr><td>${r.created.slice(0, 16).replace('T', ' ')}</td><td class="l">${esc(r.pilot)}</td><td class="l">${esc(r.zgloszenie)}</td><td class="l">${esc(r.lokalizacja)}</td>
    <td>${esc(r.od.replace('T', ' '))} – ${esc(r.do.replace('T', ' '))}</td><td>${r.model_lotne}/${r.model_warunkowo}/${r.model_nielotne}</td><td class="l">${esc(r.wniosek)}${r.uwagi ? '<br><span class="muted">' + esc(r.uwagi) + '</span>' : ''}</td>
    <td><button class="danger" data-del="${r.id}">Usuń</button></td></tr>`).join('')}</table></div>` : '<p class="muted">Brak zapisanych weryfikacji. Utwórz je w zakładce Historia.</p>';
  $('repList').querySelectorAll('[data-del]').forEach(b => b.onclick = async () => { await store.deleteReport(+b.dataset.del); renderReports(); });
}

// ---------- ustawienia ----------
const TH_LABELS = {
  windWarn: 'Wiatr – WARUNKOWO od [m/s]', windNogo: 'Wiatr – NIELOTNE od [m/s]', gustWarn: 'Porywy – WARUNKOWO od [m/s]', gustNogo: 'Porywy – NIELOTNE od [m/s]',
  precipWarn: 'Opad – WARUNKOWO od [mm/h]', precipNogo: 'Opad – NIELOTNE od [mm/h]', precipProbWarn: 'Prawdop. opadu – WARUNKOWO od [%]',
  tempMinNogo: 'Temp. min – NIELOTNE ≤ [°C]', tempMinWarn: 'Temp. min – WARUNKOWO ≤ [°C]', tempMaxWarn: 'Temp. max – WARUNKOWO ≥ [°C]', tempMaxNogo: 'Temp. max – NIELOTNE ≥ [°C]',
  spreadWarn: 'T–Td – kondensacja (WARUNKOWO) ≤ [°C]', icingTemp: 'Kondensacja – NIELOTNE przy temp. ≤ [°C] (oblodzenie)',
  humWarn: 'Wilgotność – WARUNKOWO od [%]', humNogo: 'Wilgotność – NIELOTNE od [%]', visWarn: 'Widzialność – WARUNKOWO < [m]', visNogo: 'Widzialność – NIELOTNE < [m]',
  nightIsWarn: 'Noc = WARUNKOWO'
};
// ---------- wspólne minima i lokalizacje (settings.json, hubs.json na gałęzi data) ----------
let thDirty = false, syncBusy = null;
const syncMsg = (text, cls = 'muted') => { $('thStatus').textContent = text; $('thStatus').className = 'small ' + cls; };
const when = iso => new Date(iso).toLocaleString('pl-PL', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

// Jedno wykonanie naraz: kolejne wywołania czekają na poprzednie, żeby starszy zapis nie nadpisał nowszego.
const queue = fn => syncBusy = (syncBusy || Promise.resolve()).then(fn);
const syncThresholds = () => queue(doSync), syncHubs = () => queue(doSyncHubs);
const syncAll = () => Promise.all([syncThresholds(), syncHubs()]);
async function doSync() {
  const repo = S.settings.repo, token = store.getToken(), start = store.getSync();
  try {
    const { data } = await sync.pull(repo, token, sync.MINIMA);
    const now = store.getSync();
    const what = sync.decide(data, { ...now, hasToken: !!token });
    if (what === 'adopt') {
      S.settings.thresholds = data.thresholds; store.saveSettings(S.settings);
      store.saveSync({ updated: data.updated, pending: false });
      if (!thDirty) renderThresholds();
      if (S.hours.length) { renderAll(); loadHubs(); }
    } else if (what === 'push') {
      await sync.push(repo, token, sync.MINIMA, () => ({ updated: now.updated, thresholds: S.settings.thresholds }));
      if (store.getSync().updated === now.updated) store.saveSync({ ...now, pending: false });
    }
    const s = store.getSync();
    if (s.pending) syncMsg('Zapisane tylko w tej przeglądarce. Aby zapisywać dla wszystkich komputerów, połącz GitHub poniżej.', 'c1');
    else if (s.updated) syncMsg(`Minima wspólne dla wszystkich urządzeń, ostatnia zmiana ${when(s.updated)}.`, 'c0');
    else syncMsg('Nikt jeszcze nie zapisał wspólnych minimów.');
    return true;
  } catch (e) {
    S.syncErr = e;
    if (start.pending) syncMsg(`Zapisane w tej przeglądarce, ale nie wysłane: ${e.message}. Spróbuję ponownie przy odświeżeniu.`, 'c2');
    else syncMsg(`Nie udało się sprawdzić wspólnych minimów: ${e.message}.`, 'c1');
    return false;
  }
}
function saveThresholds(t) {
  S.settings.thresholds = t; store.saveSettings(S.settings); thDirty = false;
  store.saveSync({ updated: new Date().toISOString(), pending: true });
  syncMsg('Zapisuję…'); renderAll(); loadHubs();
  return syncThresholds();
}
async function doSyncHubs() {
  const repo = S.settings.repo, token = store.getToken();
  const msg = (t, c = 'muted') => { $('hubStatus').textContent = t; $('hubStatus').className = 'small ' + c; };
  const unsent = all => all.some(h => h.u);                       // są zmiany poza listą startową
  const adopt = all => {
    if (sync.sameHubs(all, S.hubsAll)) return;
    setHubs(all); store.saveHubs(all); drawHubs(); loadHubs();
    if (!$('hubList').contains(document.activeElement)) renderHubList();
  };
  try {
    const { data } = await sync.pull(repo, token, sync.HUBS);
    adopt(sync.mergeHubs(data, S.hubsAll));
    let shared = data ? sync.sameHubs(data, S.hubsAll) : !unsent(S.hubsAll);
    if (!shared && token) { adopt(sync.mergeHubs(await sync.push(repo, token, sync.HUBS, r => sync.mergeHubs(r, S.hubsAll)), S.hubsAll)); shared = true; }
    if (shared) msg('Lokalizacje wspólne dla wszystkich urządzeń.', 'c0');
    else msg('Zmiany lokalizacji są tylko w tej przeglądarce. Aby trafiły na wszystkie, wklej klucz GitHub powyżej, pod minimami.', 'c1');
    return true;
  } catch (e) {
    S.syncErr = e; msg(`Lokalizacje zapisane w tej przeglądarce, ale nie zsynchronizowane: ${e.message}. Spróbuję ponownie przy odświeżeniu.`, 'c1');
    return false;
  }
}
// Zapis jednej zmiany (dodanie, edycja, usunięcie) i od razu wysłanie do wspólnej listy.
function changeHub(h) {
  const x = { ...h, u: new Date().toISOString() };
  setHubs(S.hubsAll.some(o => o.id === x.id) ? S.hubsAll.map(o => o.id === x.id ? x : o) : [...S.hubsAll, x]);
  store.saveHubs(S.hubsAll); drawHubs(); renderHubList(); loadHubs();
  return syncHubs();
}
const coord = (v, max) => { const n = Number(String(v).trim().replace(',', '.')); return String(v).trim() !== '' && Number.isFinite(n) && Math.abs(n) <= max ? n : null; };
function renderToken() {
  const on = !!store.getToken();
  $('ghOff').classList.toggle('hidden', on); $('ghOn').classList.toggle('hidden', !on);
}

function renderThresholds() {
  const t = S.settings.thresholds;
  $('thForm').innerHTML = Object.keys(DEFAULT_THRESHOLDS).map(k => typeof DEFAULT_THRESHOLDS[k] === 'boolean'
    ? `<label>${TH_LABELS[k]}<select data-th="${k}"><option value="false">nie</option><option value="true" ${t[k] ? 'selected' : ''}>tak</option></select></label>`
    : `<label>${TH_LABELS[k]}<input type="number" step="any" data-th="${k}" value="${t[k]}"></label>`).join('');
  thDirty = false;
}
function renderHubList() {
  $('hubList').innerHTML = S.hubs.map((h, i) => `<div class="form"><input data-hn="${i}" value="${esc(h.name)}" style="flex:1">
    <input data-hlat="${i}" value="${h.lat}" size="8"><input data-hlon="${i}" value="${h.lon}" size="8">
    <button class="ghost" data-hsave="${i}">Zapisz</button><button class="danger" data-hdel="${i}">Usuń</button></div>`).join('');
  const list = S.hubs; // lista z chwili rysowania: przyciski dotyczą właściwych wpisów także po synchronizacji w tle
  const val = (k, i) => $('hubList').querySelector(`[data-${k}="${i}"]`).value;
  $('hubList').querySelectorAll('[data-hsave]').forEach(b => b.onclick = () => {
    const i = +b.dataset.hsave, name = val('hn', i).trim(), lat = coord(val('hlat', i), 90), lon = coord(val('hlon', i), 180);
    if (!name || lat == null || lon == null) { $('hubStatus').textContent = 'Nie zapisano. Podaj nazwę i poprawne współrzędne.'; $('hubStatus').className = 'small c2'; return; }
    changeHub({ id: list[i].id, name, lat, lon });
  });
  $('hubList').querySelectorAll('[data-hdel]').forEach(b => b.onclick = () => {
    const h = list[+b.dataset.hdel];
    if (confirm(`Usunąć lokalizację „${h.name}”? Zniknie na wszystkich urządzeniach.`)) changeHub({ id: h.id, del: true });
  });
}

function renderSettings() {
  renderToken();
  $('model').value = S.settings.model || 'best_match';
  $('repo').value = S.settings.repo;
  $('theme').value = store.getTheme();
  renderHubList();
  $('about').textContent = `Wersja ${APP_VERSION}. Dane: Open-Meteo (CC BY 4.0), MET Norway (CC BY 4.0), Iowa Environmental Mesonet, aviationweather.gov, IMGW-PIB. Ocena ma charakter pomocniczy – decyzję o locie podejmuje pilot.`;
}

function applyTheme() { const t = store.getTheme(); if (t === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.dataset.theme = t; }

// ---------- wyszukiwarka ----------
let st;
$('search').oninput = e => {
  clearTimeout(st); const q = e.target.value.trim();
  if (q.length < 3) { $('searchRes').innerHTML = ''; return; }
  st = setTimeout(async () => {
    try {
      const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=pl&format=json`).then(r => r.json());
      $('searchRes').innerHTML = (r.results || []).map((x, i) => `<div data-i="${i}">${esc(x.name)}, ${esc(x.admin1 || '')} ${esc(x.country_code || '')}</div>`).join('');
      $('searchRes').querySelectorAll('div').forEach(d => d.onclick = () => {
        const x = r.results[+d.dataset.i]; $('searchRes').innerHTML = ''; $('search').value = '';
        setLoc({ name: x.name, lat: x.latitude, lon: x.longitude });
      });
    } catch { $('searchRes').innerHTML = '<div>Błąd wyszukiwania</div>'; }
  }, 350);
};

// ---------- zdarzenia ----------
$('tabs').querySelectorAll('button').forEach(b => b.onclick = () => {
  $('tabs').querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.id === 'tab-' + b.dataset.tab));
  if (b.dataset.tab === 'now') setTimeout(() => map.invalidateSize(), 50);
  if (b.dataset.tab === 'rep') renderReports();
});
$('alt').oninput = e => { S.settings.altitude = +e.target.value; store.saveSettings(S.settings); renderAll(); };
$('refreshBtn').onclick = () => load(true);
$('update').onclick = () => location.reload();
$('hPrevNight').onclick = presetNight;
$('hYesterday').onclick = presetYesterday;
$('hGo').onclick = runHistory;
$('rSave').onclick = e => { if (!$('rPilot').value) { e.preventDefault(); $('rPilot').focus(); return; } saveReport(); };
$('repCsv').onclick = async () => store.download('raporty_pilotow.csv', store.toCSV(await store.listReports()));
$('thSave').onclick = () => {
  const t = {};
  for (const i of document.querySelectorAll('[data-th]')) {
    if (i.tagName !== 'SELECT' && (i.value.trim() === '' || !Number.isFinite(+i.value))) { syncMsg(`Nie zapisano. Wpisz liczbę w polu: ${TH_LABELS[i.dataset.th]}`, 'c2'); i.focus(); return; }
    t[i.dataset.th] = i.tagName === 'SELECT' ? i.value === 'true' : +i.value;
  }
  saveThresholds(t);
};
$('thForm').oninput = () => { thDirty = true; };
$('ghConnect').onclick = async () => {
  const token = $('ghToken').value.trim(); if (!token) { $('ghToken').focus(); return; }
  $('ghMsg').textContent = 'Sprawdzam klucz…'; $('ghMsg').className = 'small muted';
  try {
    // Najpierw weź istniejące wspólne minima, potem próbny zapis potwierdza prawa klucza.
    store.saveToken(token);
    if (!await syncThresholds()) throw S.syncErr;
    const s = store.getSync(), updated = s.updated || new Date().toISOString();
    await sync.push(S.settings.repo, token, sync.MINIMA, () => ({ updated, thresholds: S.settings.thresholds }));
    store.saveSync({ updated, pending: false });
    $('ghToken').value = ''; $('ghMsg').textContent = ''; renderToken(); syncAll();
  } catch (e) { store.saveToken(''); $('ghMsg').textContent = `Nie połączono: ${e.message}.`; $('ghMsg').className = 'small c2'; }
};
$('ghDisconnect').onclick = () => { store.saveToken(''); renderToken(); };
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { syncAll(); checkVersion(); } });
$('thReset').onclick = () => { saveThresholds({ ...DEFAULT_THRESHOLDS }); renderThresholds(); };
$('hubAdd').onclick = () => {
  const name = (prompt('Nazwa lokalizacji', S.loc.name) || '').trim(); if (!name) return;
  changeHub({ id: 'h' + Date.now() + Math.random().toString(36).slice(2, 6), name, lat: +S.loc.lat.toFixed(5), lon: +S.loc.lon.toFixed(5) });
};
$('genSave').onclick = () => {
  S.settings.model = $('model').value; S.settings.repo = $('repo').value.trim();
  store.saveSettings(S.settings); store.saveTheme($('theme').value); applyTheme(); load();
};
window.addEventListener('online', () => load());
setInterval(() => { if (document.visibilityState === 'visible') load(); }, 10 * 60000);

// ---------- start ----------
applyTheme();
initMap();
renderThresholds();
renderSettings();
presetNight();
initNotify(S);
$('footer').textContent = `Pogoda BSP v${APP_VERSION} · ${IMGW_ATTRIBUTION} · Open-Meteo.com`;
setLoc(store.getLoc() || S.hubs[0] || { name: 'Łódź', lat: 51.76, lon: 19.46 });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
