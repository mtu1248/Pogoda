import { APP_VERSION, AIRPORTS, EPPT, DEFAULT_SETTINGS, DEFAULT_THRESHOLDS, IMGW_ATTRIBUTION, RATING_MODELS } from './config.js';
import { assess, spreadState, omToHours, obsWithProfile, windProfile, LEVEL_NAME, WMO_PL, fmtVis, nearest, haversine } from './assess.js';
import { newestMetars } from './metar.js';
import { NEAR_KM, addDays, addHours, archiveObs, hourKey, icingNote, loadArchive, loadModel, nearestFrom, ratePeriod, rates, recentNights, warsaw, withPastIcing } from './history.js';
import { AHEAD, BACK, axis, fitLabels, futureCell, lane, nextWindow, pastCell, series, window30 } from './timeline.js';
import { ICING_PAGE, ICING_WARN, fetchIcing, icingName, icingRange, riskAt } from './icing.js';
import { GAMET_PAGE, fetchGamet, fetchWarnings, gametFor, gametIce, sectorAt } from './gamet.js';
import * as src from './sources.js';
import * as store from './store.js';
import * as sync from './sync.js';

const $ = id => document.getElementById(id);
const TZ = 'Europe/Warsaw';
const S = { settings: store.getSettings(), hubsAll: store.getHubs(), hubs: [], loc: null, hours: [], daily: null, latest: null, obs: [], hubLv: {}, hubHours: {}, hubRate: {}, hist: null };
const setHubs = all => { S.hubsAll = all; S.hubs = all.filter(h => !h.del); };
setHubs(S.hubsAll);
// Obiekt pod wybranym miejscem i minima, które tam obowiązują (wspólne + własne obiektu). Każda ocena bierze minima stąd.
const hubOf = l => l && (S.hubs.find(h => h.id === l.id) || S.hubs.find(h => haversine(h.lat, h.lon, l.lat, l.lon) < .05));
// icingOn = wybrany model oceny; dokładany tylko tutaj, więc nie trafia do zapisywanych minimów.
const withIce = () => S.settings.rating !== 'old', ratingName = () => RATING_MODELS[withIce() ? 'icing' : 'old'];
const minimaAt = l => ({ ...sync.minimaFor(hubOf(l), S.settings.thresholds), icingOn: withIce() });

// ---------- czas ----------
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
  $('hubs').querySelectorAll('button').forEach(b => b.onclick = () => { if (tabOpen('all')) openTab('now'); setLoc(S.hubs.find(h => h.id === b.dataset.hub)); });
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
    src.fetchImgwSynop(),
    src.fetchImgwMeteo(),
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
    else { S.hours = []; S.daily = null; } // nie pokazuj godzin poprzedniego miejsca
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
  loadAviation();
  freshenCollected(manual);
  checkVersion();
}

// Pomiary: METAR i IMGW bezpośrednio ze źródeł, dane zbieracza jako zapas; stacja Piotrków tylko ze zbieracza.
function buildObs() {
  const c = S.collected, L = S.live;
  S.latest = { ...(c || {}), metar: newestMetars(L.metars, c?.metar || []), taf: L.tafs.length ? L.tafs : c?.taf || [] };
  S.obs = obsAt(S.loc);
}
function obsAt({ lat, lon }) {
  const c = S.collected, L = S.live;
  return [...src.piotrkowNear(S.latest, lat, lon), ...src.nearestMetars(S.latest, lat, lon, 3),
    ...nearestFrom((L.synop.length ? L.synop : c?.synop || []).map(src.synopToObs), lat, lon, 2),
    ...src.pickMeteo(L.meteo.length ? L.meteo : c?.meteo || [], lat, lon)];
}

// Oblodzenie i komunikaty z IMGW Awiacja: raz dla wszystkich lokalizacji, najwyżej co 25 minut (po błędzie co 5).
async function loadAviation() {
  if (S.air && Date.now() - S.air.at < (S.air.errs.length ? 4.5 : 25) * 60000) return;
  const old = S.air?.data || {}, air = S.air = { at: Date.now(), errs: [], data: old };
  const [ice, gamet, warn] = await Promise.allSettled([fetchIcing(), fetchGamet(), fetchWarnings()]);
  const take = (r, name, was) => { if (r.status === 'fulfilled') return r.value; air.errs.push(`${name}: ${r.reason.message}`); return was; };
  air.data = { ice: take(ice, 'mapa oblodzenia', old.ice), gamet: take(gamet, 'GAMET', old.gamet), warn: take(warn, 'AIRMET i SIGMET', null) };
  renderAll();
}
// Ryzyko z mapy IMGW dla godzin od teraz. Minione biorą zapis ze zbieracza (withPastIcing), tak samo jak raport nocy.
function withIcing({ lat, lon }, hours) {
  const ice = S.air?.data.ice; if (!ice) return hours;
  const k = hourKey(warsaw()), by = new Map(ice.map(f => [hourKey(warsaw(f.time)), f]));
  return hours.map(h => { const f = hourKey(h.time) >= k && by.get(hourKey(h.time)); return f ? { ...h, icing: riskAt(f.im, lat, lon) } : h; });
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
      if (c && c.t > before) { S.collected = c; buildObs(); renderAll(); msg(''); return; }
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

// Prognozy wszystkich lokalizacji (bieżąca jest już pobrana w load()).
async function loadHubs() {
  await Promise.all(S.hubs.map(async h => {
    if (isHere(h)) return;
    try { S.hubHours[h.id] = { lat: h.lat, lon: h.lon, hours: omToHours(await src.fetchForecast(h.lat, h.lon, S.settings.model)) }; }
    catch { /* zostają poprzednie godziny */ }
  }));
  S.hubsReady = true; rateHubs(); loadPast();
}
const isHere = h => S.loc && haversine(h.lat, h.lon, S.loc.lat, S.loc.lon) < .05;

// Ocena lokalizacji z pobranych danych: teraz = gorsze z model + świeże pomiary, dalej sam model.
function rateHubs() {
  const alt = S.settings.altitude, k = hourKey(warsaw());
  S.hubLv = {}; S.hubRate = {}; // `model` = wszystkie pobrane godziny, także minione
  for (const h of S.hubs) {
    const th = minimaAt(h);
    const kept = S.hubHours[h.id], all = isHere(h) ? S.hours : kept?.lat === h.lat && kept?.lon === h.lon ? kept.hours : [];
    const hours = withIcing(h, all.filter(x => hourKey(x.time) >= k).slice(0, 72)).map(x => ({ ...x, a: assess(x, th, alt), level: null }));
    if (!hours.length || hourKey(hours[0].time) !== k) continue;
    for (const x of hours) x.level = x.a.level;
    const cur = hours[0], fresh = S.latest ? freshObs(obsAt(h)).map(o => ({ o, a: assess(obsWithProfile(o, cur), th, alt) })) : [];
    cur.level = Math.max(cur.a.level, ...fresh.map(x => x.a.level));
    const why = [...cur.a.reasons.map(r => ({ ...r, from: 'model' })), ...fresh.flatMap(x => x.a.reasons.map(r => ({ ...r, from: x.o.name && x.o.source !== 'IMGW synop' ? x.o.name : x.o.station })))]
      .filter(r => r.level > 0).sort((a, b) => b.level - a.level);
    S.hubLv[h.id] = cur.level; S.hubRate[h.id] = { hours, level: cur.level, why, model: all };
  }
  drawHubs(); renderTable();
}

const futureHours = (n = 72) => { const k = hourKey(warsaw()); const i = S.hours.findIndex(h => hourKey(h.time) === k); return i < 0 ? [] : withIcing(S.loc, S.hours.slice(i, i + n)); };

// Pomiary liczone do werdyktu: ≤ 40 km i nie starsze niż 90 min.
const freshObs = obs => obs.filter(o => o.dist <= NEAR_KM && o.time && Date.now() - new Date(o.time) < 90 * 60000);

// ---------- render ----------
function renderRating() {
  $('rating').innerHTML = `<span>Model oceny</span><div>${Object.entries(RATING_MODELS).map(([k, n]) => `<button data-rating="${k}" aria-pressed="${n === ratingName()}">${n}</button>`).join('')}</div>`;
  $('rating').querySelectorAll('button').forEach(b => b.onclick = () => {
    if (RATING_MODELS[b.dataset.rating] === ratingName()) return;
    S.settings.rating = b.dataset.rating; store.saveSettings(S.settings); S.rep = null;
    renderRating(); renderAll();
    // Otwarty raport i Historia liczą się od nowa, żeby nie zostały w poprzednim modelu.
    $('repOut').innerHTML = ''; if (tabOpen('rep')) runReport();
    if ($('histOut').innerHTML) runHistory();
  });
}
function renderAll() { renderNow(); renderForecast(); rateHubs(); }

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
const humTxt = o => (o.humCalc && o.hum != null ? '~' : '') + f0(o.hum); // ~ = wyliczona z T i Td
const spreadCell = (t, d, th) => { const s = spreadState(t, d, th); return s ? `<td class="${s.alarm ? 'alarm' : 'sc' + s.level}">${f1(s.spread)}</td>` : '<td>–</td>'; };

function renderNow() {
  const th = minimaAt(S.loc), alt = S.settings.altitude;
  const cur = futureHours(1)[0];
  renderAviation();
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
  const mt = fresh.find(o => o.source === 'METAR'), fromMetar = t => mt && t ? `<br>METAR ${esc(mt.station)}: ${t}` : ''; // najbliższy świeży METAR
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
      <div><b>${f0(cur.hum)}%</b><span>wilgotność${fromMetar(mt?.hum != null && humTxt(mt) + '%')}</span></div>
      <div><b>${f1(cur.precip)}</b><span>opad mm/h (${f0(cur.precipProb)}%)</span></div>
      <div><b>${cur.vis != null ? fmtVis(cur.vis) : '–'}</b><span>widzialność${fromMetar(mt?.vis != null && fmtVis(mt.vis))}</span></div>
      <div><b>${f0(cur.cloudLow)}%</b><span>chmury niskie</span></div>
    </div>
    <p class="muted small">${sun}${ownNote(hubOf(S.loc), '<br>')}</p>`;

  // profil wiatru
  const prof = windProfile(cur.wind10, cur.wind80, cur.wind120, cur.gust10);
  const gustOn = th.gustOn !== false;
  const max = Math.max(series(th).limit, ...prof.map(p => p.gust || p.wind || 0)) * 1.05;
  $('profile').innerHTML = '<div class="prof">' + prof.slice().reverse().map(p => {
    const lv = p.wind >= th.windNogo || (gustOn && p.gust >= th.gustNogo) ? 2 : p.wind >= th.windWarn || (gustOn && p.gust >= th.gustWarn) ? 1 : 0;
    const col = ['var(--go)', 'var(--warn)', 'var(--nogo)'][lv];
    return `<span class="${p.h === alt ? 'cur' : ''}">${p.h} m</span>
      <div class="bar"><i style="width:${100 * p.wind / max}%;background:${col}"></i>${p.gust ? `<u style="left:${100 * p.gust / max}%"></u>` : ''}</div>
      <span>${f1(p.wind)} / ${f1(p.gust)}</span>`;
  }).join('') + '</div><p class="muted small">Słupek = wiatr średni, kreska = poryw [m/s]' + (gustOn ? '' : ' (nie wchodzi do oceny)') + '. 10/80/120 m z modelu, pośrednie interpolowane.</p>';

  // 12 h
  $('next12').innerHTML = futureHours(12).map(h => {
    const x = assess(h, th, alt);
    return `<div class="bg${x.level}" title="${esc(x.reasons.map(r => r.text).join('\n'))}"><b>${hh(h.time)}</b><br>${f1(x.wind)}<br>${f0(h.temp)}°${spreadState(h.temp, h.dew, th)?.alarm ? '<br><span class="alarm">T–Td</span>' : ''}</div>`;
  }).join('');

  // pomiary
  const rows = S.obs.map(o => {
    const x = assess(obsWithProfile(o, cur), th, alt);
    return `<tr><td class="l">${esc(o.source)}</td><td class="l">${esc(o.station)}${o.name && o.name !== o.station ? ' ' + esc(o.name) : ''}</td><td>${f0(o.dist)} km</td>
      <td>${o.time ? ago(o.time) : '–'}</td><td>${f1(o.temp)}</td><td>${f1(o.dew)}</td>${spreadCell(o.temp, o.dew, th)}<td>${humTxt(o)}</td>
      <td>${f1(o.wind10)}</td><td>${f1(o.gust10)}</td><td>${o.precip10min != null ? f1(o.precip10min) + ' mm' : '–'}</td><td>${o.vis != null ? fmtVis(o.vis) : '–'}</td>
      <td class="l">${esc((o.wx || []).join(' '))}</td><td>${obsPill(o, x.level)}</td></tr>`;
  }).join('');
  $('obs').innerHTML = rows ? `<div class="scroll"><table class="tbl"><tr><th>Źródło</th><th>Stacja</th><th>Odl.</th><th>Czas</th><th>T °C</th><th>Td °C</th><th>T–Td</th><th>RH %</th><th>Wiatr</th><th>Poryw</th><th>Opad 10 min</th><th>Widz.</th><th>Zjawiska</th><th>Ocena</th></tr>${rows}</table></div>` : '<p class="muted">Brak pomiarów.</p>';
  const metarRaw = S.obs.filter(o => o.raw).map(o => esc(o.raw)).join('<br>');
  const silent = nearest(AIRPORTS, S.loc.lat, S.loc.lon, 8).filter(p => p.dist <= NEAR_KM && !S.latest?.metar?.some(m => m.icaoId === p.icao));
  const pkNear = haversine(S.loc.lat, S.loc.lon, EPPT.lat, EPPT.lon) <= EPPT.maxKm;
  const pkMissing = pkNear && S.latest && !S.obs.some(o => o.station === EPPT.icao);
  $('obsNote').innerHTML = (metarRaw ? `<div class="mono">${metarRaw}</div>` : '') +
    (pkMissing ? `<p class="c1">Stacja lotniska Piotrków: brak pomiarów${S.latest.piotrkow?.error ? ' (' + esc(S.latest.piotrkow.error) + ')' : ''}.</p>` : '') +
    (silent.length && S.latest?.metar?.length ? `<p>Bez własnej depeszy METAR: ${silent.map(p => `${p.icao} ${esc(p.name)}`).join(', ')}. Niektóre serwisy podstawiają tam depeszę sąsiedniego lotniska.</p>` : '') +
    `<p>Wiatr w m/s. Wilgotność ze znakiem ~ jest wyliczona z temperatury i punktu rosy, które METAR podaje w pełnych stopniach (dokładność kilku punktów). Ocena pomiaru: wiatr przy ziemi przeskalowany kształtem profilu z modelu. ${IMGW_ATTRIBUTION}.` +
    ` METAR/TAF: MET Norway.${S.collected ? ` Stacja Piotrków odczytana ${ago(S.collected.t)}.` : ''}</p>` +
    (S.errs.length ? `<p class="c1">Nie udało się: ${esc(S.errs.join('; '))}</p>` : '');
  $('taf').innerHTML = src.nearestTafs(S.latest, S.loc.lat, S.loc.lon, 2).map(t => `<b>${esc(t.name)}, ${f0(t.dist)} km</b><br>${esc(t.raw)}`).join('<br><br>') || '<span class="muted">brak</span>';
}

// Karta IMGW: ryzyko z mapy godzina po godzinie, oblodzenie z GAMET dla sektora i ostrzeżenia dla Polski.
function renderAviation() {
  const d = S.air?.data || {}, sector = sectorAt(S.loc.lat, S.loc.lon), g = gametFor(d.gamet, sector);
  const link = (url, text) => `<a href="${url}" target="_blank" rel="noopener">${text}</a>`, wait = !S.air || (!S.air.errs.length && !d.ice);
  const hrs = futureHours(24).filter(h => h.icing != null), top = hrs.reduce((m, h) => h.icing > (m?.icing ?? -1) ? h : m, null);
  const risk = hrs.filter(h => h.icing >= ICING_WARN);
  const ice = !hrs.length ? (wait ? 'Wczytuję mapę oblodzenia…' : 'Brak aktualnej mapy oblodzenia dla tego miejsca.')
    : `<b class="c${risk.length ? 1 : 0}">${risk.length ? `Oblodzenie ${icingName(top.icing)}, ryzyko do ${icingRange(top.icing).replace(/^.*–/, '')} ok. ${hh(top.time)}` : 'Bez istotnego ryzyka oblodzenia'}</b> w warstwie do 450 m, prognoza do ${dayLabel(hrs.at(-1).time)} ${hh(hrs.at(-1).time)}.`;
  const at = (day, h) => { const t = new Date(day); t.setUTCHours(h); return hh(warsaw(t)); };
  const list = g ? gametIce(g.message, S.loc.lat, S.loc.lon) : [];
  const gam = !sector ? '' : !g ? (!d.gamet ? '' : `<p>GAMET ${sector}: brak ważnej prognozy.</p>`)
    : `<p><b>GAMET, sektor ${sector}</b>, ważny ${hh(warsaw(new Date(g.validFrom)))}–${hh(warsaw(new Date(g.validTo)))}. ${list.length ? 'Oblodzenie:' : 'Nie zapowiada oblodzenia dla tego miejsca.'}</p>
      ${list.length ? `<ul class="reasons">${list.map(x => `<li class="${x.base != null && x.base > 450 ? 'muted' : 'c1'}">${x.from != null ? `${at(g.validFrom, x.from)}–${at(g.validFrom, x.to)}: ` : ''}${x.base == null ? 'wysokość niepodana' : x.base ? `od ok. ${Math.round(x.base / 50) * 50} m n.p.m.` : 'od ziemi'} <span class="mono small">${esc(x.text)}</span></li>`).join('')}</ul>` : ''}
      <details><summary class="small">Cała depesza</summary><div class="mono small scroll">${esc(g.message.trim())}</div></details>`;
  const warn = d.warn == null ? '' : d.warn.length ? `<p class="c1"><b>AIRMET i SIGMET dla Polski:</b></p><div class="mono small">${d.warn.map(esc).join('<br><br>')}</div>` : '<p>AIRMET i SIGMET: brak ostrzeżeń dla Polski.</p>';
  $('imgwAir').innerHTML = `<p>${ice}</p>${hrs.length ? `<div class="strip">${hrs.slice(0, 16).map(h => `<div class="bg${h.icing >= ICING_WARN ? 1 : 0}"><b>${hh(h.time)}</b><br>${icingRange(h.icing)}</div>`).join('')}</div>` : ''}${gam}${warn}
    ${S.air?.errs.length ? `<p class="small c1">Nie udało się pobrać: ${esc(S.air.errs.join('; '))}.</p>` : ''}
    <p class="muted small">Ryzyko odczytane z koloru mapy (najwyższe w promieniu ok. 5 km), ${withIce() ? 'od 30% daje WARUNKOWO' : 'w modelu „Poprzedni” nie wchodzi do oceny'}. GAMET, AIRMET i SIGMET są informacją i nie wchodzą do oceny. ${IMGW_ATTRIBUTION}, dane przetworzone: ${link(ICING_PAGE, 'mapa oblodzenia')}, ${link(GAMET_PAGE, 'GAMET')}.</p>`;
}

function renderForecast() {
  const th = minimaAt(S.loc), alt = S.settings.altitude;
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
      <td>${f1(h.gust10)}</td><td>${f0(h.dir10)}°</td><td>${f1(h.temp)}</td><td>${f1(h.dew)}</td>${spreadCell(h.temp, h.dew, th)}<td>${f0(h.hum)}</td>
      <td>${f1(h.precip)}</td><td>${f0(h.precipProb)}</td><td>${h.vis != null ? fmtVis(h.vis) : '–'}</td>
      <td class="l">${esc(WMO_PL[h.code] || '')}${h.a.reasons.filter(r => r.level > 0).length ? ' · ' + esc(h.a.reasons.filter(r => r.level > 0).map(r => r.param).join(', ')) : ''}</td></tr>`;
  }
  $('fcTable').innerHTML = html;
}

// ---------- historia ----------
function setRange(from, to) { $('hFrom').value = from; $('hTo').value = to; }
function presetNight() {
  const today = warsaw().slice(0, 10);
  setRange(`${addDays(today, -1)}T20:00`, `${today}T06:00`);
}
function presetYesterday() {
  const yd = addDays(warsaw().slice(0, 10), -1);
  setRange(`${yd}T00:00`, `${yd}T23:59`);
}
const whyText = r => r.why.map(w => `${w.param} ${w.n} h${w.peak ? ` (${w.peak})` : ''}`).join(', ');
const conclusion = r => `${r.verdict.label}. ${r.verdict.text}`;
const basis = r => r.measured
  ? `Pomiary w ${r.measured} z ${r.hours.length} h: ${r.stations.map(s => `${s.station} (${f0(s.dist)} km)`).join(', ')}${r.measured < r.hours.length ? '. Reszta tylko z modelu' : ''}.`
  : `Tylko model, bez pomiarów do ${NEAR_KM} km.`;
const iceOut = () => withIce() ? '' : ' Model „Poprzedni” nie bierze tego do oceny.';
const differ = r => r.differ ? `Model i pomiary różnią się co do NIELOTNE w ${r.differ} h.` : '';
const cntLine = c => `${pill(0)} ${c[0]} h &nbsp; ${pill(1)} ${c[1]} h &nbsp; ${pill(2)} ${c[2]} h`;
// Okres kończy się najpóźniej teraz: przyszłe godziny to prognoza, nie historia.
function checkRange(from, to) {
  const now = warsaw();
  if (!from || !to || from >= to) return { err: 'Podaj poprawny zakres.' };
  if (from >= now) return { err: 'Ten okres jeszcze się nie zaczął.' };
  return { from, to: to > now ? now : to };
}

async function runHistory() {
  const { err, from, to } = checkRange($('hFrom').value, $('hTo').value);
  if (err) { $('histOut').innerHTML = `<div class="card c2">${err}</div>`; return; }
  const alt = S.settings.altitude, loc = { ...S.loc }, th = minimaAt(loc);
  const seq = runHistory.seq = (runHistory.seq || 0) + 1;
  $('histOut').innerHTML = '<div class="card">Pobieram…</div>';
  const [mod, archive] = await Promise.all([loadModel(loc, from, to, S.settings.model).catch(e => e), loadArchive(S.settings.repo, [loc], from, to)]);
  if (seq !== runHistory.seq) return;
  const modelErr = mod instanceof Error ? mod.message : null, mh = modelErr ? [] : withPastIcing(loc, mod, archive.icing);
  const obs = archiveObs(loc, archive, mh, from, to, th, alt), rated = obs.filter(rates), obsCnt = [0, 0, 0];
  rated.forEach(o => obsCnt[o.a.level]++);
  const r = ratePeriod(mh, obs, from, to, th, alt), model = r.hours.map(h => h.model).filter(Boolean);
  const mCnt = [0, 0, 0]; model.forEach(h => mCnt[h.a.level]++);
  S.hist = { loc, from, to, alt, rating: ratingName(), r, obsN: rated.length, obsNogo: obsCnt[2] };

  $('histOut').innerHTML = `
    <div class="card">
      <h3>${esc(loc.name)} · ${from.replace('T', ' ')} – ${to.replace('T', ' ')} · do ${alt} m · model: ${ratingName()}</h3>
      <p><b>${esc(conclusion(r))}</b></p>
      <p>Łącznie: ${cntLine(r.cnt)}</p>
      ${model.length ? `<p class="small">Sam model: ${LEVEL_NAME.map((n, i) => `${n} ${mCnt[i]} h`).join(', ')}</p>` : `<p class="c1">Model: ${esc(modelErr || 'brak danych')}</p>`}
      <p class="small">Odczyty pomiarów (${rated.length}): ${LEVEL_NAME.map((n, i) => `${n} ${obsCnt[i]}`).join(', ')}</p>
      ${r.why.length ? `<p>Główne przyczyny: ${esc(whyText(r))}</p>` : ''}
      <p class="small${icingNote(r.hours).warned ? ' c1' : ''}">${icingNote(r.hours).text}${iceOut()}</p>
      <p class="small muted">${esc(basis(r))} ${differ(r)} Dalsze stacje są w tabeli, ale nie wchodzą do oceny.${ownNote(hubOf(loc), ' ')}</p>
      ${archive.errs.length ? `<p class="small c1">Nie udało się pobrać: ${esc(archive.errs.join('; '))}</p>` : ''}
      <div class="form"><button class="primary" id="hSave">Zapisz weryfikację pilota</button><button class="ghost" id="hCsv">CSV godzinowe</button></div>
    </div>
    ${model.length ? `<div class="card scroll"><h3>Model godzinowo</h3><table class="tbl"><tr><th>Godz.</th><th>Ocena</th><th>Wiatr 0–${alt} m</th><th>Poryw</th><th>T</th><th>Td</th><th>T–Td</th><th>RH</th><th>Opad</th><th>Widz.</th><th>Przyczyny</th></tr>
      ${model.map(h => `<tr class="bg${h.a.level}"><td>${dayLabel(h.time)} ${hh(h.time)}</td><td>${pill(h.a.level)}</td><td>${f1(h.a.wind)}</td><td>${f1(h.a.gust)}</td><td>${f1(h.temp)}</td><td>${f1(h.dew)}</td>${spreadCell(h.temp, h.dew, th)}<td>${f0(h.hum)}</td><td>${f1(h.precip)}</td><td>${h.vis != null ? fmtVis(h.vis) : '–'}</td><td class="l">${esc(h.a.reasons.filter(r => r.level > 0).map(r => r.text).join('; '))}</td></tr>`).join('')}</table></div>` : ''}
    ${obs.length ? `<div class="card scroll"><h3>Pomiary z archiwum</h3><table class="tbl"><tr><th>Czas</th><th>Źródło</th><th>Stacja</th><th>Odl.</th><th>T</th><th>Td</th><th>T–Td</th><th>RH %</th><th>Wiatr</th><th>Poryw</th><th>Opad 10 min</th><th>Widz.</th><th>Ocena</th><th>Przyczyny / METAR</th></tr>
      ${obs.map(o => `<tr class="bg${o.a.level}"><td>${o.lt.replace('T', ' ')}</td><td class="l">${esc(o.source)}</td><td class="l">${esc(o.station)}</td><td>${f0(o.dist)}</td><td>${f1(o.temp)}</td><td>${f1(o.dew)}</td>${spreadCell(o.temp, o.dew, th)}<td>${humTxt(o)}</td><td>${f1(o.wind10)}</td><td>${f1(o.gust10)}</td><td>${o.precip10min != null ? f1(o.precip10min) : '–'}</td><td>${o.vis != null ? fmtVis(o.vis) : '–'}</td><td>${obsPill(o, o.a.level)}</td><td class="l small">${esc(o.a.reasons.filter(r => r.level > 0).map(r => r.text).join('; '))}${o.raw ? '<br><span class="mono">' + esc(o.raw) + '</span>' : ''}</td></tr>`).join('')}</table></div>` : ''}`;
  $('hSave').onclick = () => $('repDlg').showModal();
  $('hCsv').onclick = () => model.length && store.download(`historia_${from.slice(0, 10)}.csv`, store.toCSV(model.map(h => ({
    czas: h.time, ocena: LEVEL_NAME[h.a.level], wiatr_warstwa: f1(h.a.wind), poryw: f1(h.a.gust), wiatr10: h.wind10, wiatr80: h.wind80, wiatr120: h.wind120,
    temp: h.temp, punkt_rosy: h.dew, wilgotnosc: h.hum, opad: h.precip, widzialnosc: h.vis, przyczyny: h.a.reasons.filter(r => r.level > 0).map(r => r.text).join('; ')
  }))));
}

// ---------- wszystkie lokalizacje: teraz i najbliższa doba ----------
const openTab = id => document.querySelector(`[data-tab=${id}]`).click();
// Pasek godzin: numer godziny + litera L/W/N; `mark` = godzina z pomiarem.
const hourStrip = (hours, mark, tip) => `<div class="hrs" style="--d:${Math.min(hours.length, 24)};--m:${Math.min(hours.length, 12)}">${hours.map(h =>
  `<i class="${h.level == null ? '' : 'bg' + h.level}${mark(h) ? ' ms' : ''}" title="${esc(`${dayLabel(h.time)} ${hh(h.time)} ${LEVEL_NAME[h.level] || 'brak danych'}${tip(h)}`)}"><small>${h.time.slice(11, 13)}</small><b>${'LWN'[h.level] ?? '–'}</b></i>`).join('')}</div>`;
const reasonsText = a => a.reasons.filter(r => r.level > 0).map(r => r.text).join('; ');

const tabOpen = id => $('tab-' + id).classList.contains('active');
let tl = {}; // godziny narysowane na osi, do podpowiedzi
function renderTable() {
  if (!tabOpen('all')) return; // przeszłość liczymy z całego archiwum, więc tylko na widoku
  const now = warsaw(), k = hourKey(now) + ':00', from = addHours(k, -BACK), alt = S.settings.altitude;
  const arch = S.past?.data || { snaps: [], metars: [] };
  tl = {};
  $('allAlt').textContent = `do ${alt} m`; $('allAlt').className = alt === DEFAULT_SETTINGS.altitude ? 'muted' : 'c1';
  const lim = {};
  for (const h of S.hubs) {
    const r = S.hubRate[h.id]; if (!r) continue;
    const th = minimaAt(h); lim[h.id] = series(th);
    const old = withPastIcing(h, r.model, arch.icing), past = ratePeriod(old, archiveObs(h, arch, old, from, k, th, alt), from, k, th, alt).hours.map(pastCell);
    tl[h.id] = window30(now, [...past, ...r.hours.slice(0, AHEAD).map((x, i) => futureCell(x, i ? null : r.why))]);
  }
  const all = Object.values(tl), max = Math.max(...Object.values(lim).map(s => s.limit * 1.25), ...Object.entries(tl).flatMap(([id, cs]) => cs.flatMap(c => [c[lim[id].v] || 0, c[lim[id].m] || 0])));
  $('allTable').innerHTML = !S.hubs.length ? '<p class="muted">Dodaj lokalizacje w Ustawieniach.</p>' :
    (all[0] ? `<div class="tl-row head"><div></div>${axis(all[0], now, dayLabel)}<div></div></div>` : '') + S.hubs.map(h => {
      const r = S.hubRate[h.id], name = `<button class="tl-name" data-go="${h.id}">${esc(h.name)} <span class="muted">›</span></button>`;
      if (!r) return `<div class="tl-row"><div>${name}<span class="muted small">${S.hubsReady ? 'brak danych prognozy' : 'wczytuję prognozę…'}</span></div></div>`;
      const w = nextWindow(r.hours, now);
      return `<div class="tl-row"><div class="tl-id">${name}${pill(r.level)}${lim[h.id].v === 'wind' ? '<span class="muted small tl-ser">wykres: wiatr stały</span>' : ''}</div>
        <div class="tl" data-tl="${h.id}">${lane(tl[h.id], now, lim[h.id], max)}</div>
        <div class="tl-win"><b class="${w.go ? 'c0' : ''}">${w.big}</b><span>${w.sub}</span>${r.why.length ? `<span class="muted">Teraz: ${esc(r.why.slice(0, 2).map(x => `${x.text} [${x.from}]`).join('; '))}</span>` : ''}</div></div>`;
    }).join('');
  $('tlNote').textContent = S.past?.data ? (S.past.data.errs.length ? `Nie udało się pobrać: ${S.past.data.errs.join('; ')}.` : '') : 'Pobieram pomiary z ostatnich 12 godzin…';
  $('allTable').querySelectorAll('[data-go]').forEach(b => b.onclick = () => { openTab('now'); setLoc(S.hubs.find(h => h.id === b.dataset.go)); });
  $('allTable').querySelectorAll('[data-tl]').forEach(e => { e.onpointermove = e.onpointerdown = ev => tlTip(e, ev); e.onpointerleave = ev => { if (ev.pointerType === 'mouse') tlTip(); }; });
  fitLabels($('allTable'));
}
// Pomiary z ostatnich godzin; odświeżane najwyżej co 10 minut.
async function loadPast() {
  const key = S.hubs.map(h => [h.id, h.lat, h.lon]).join();
  if (!tabOpen('all') || !S.hubs.length || (S.past?.key === key && Date.now() - S.past.at < 9.5 * 60000)) return;
  const mine = S.past = { key, at: Date.now(), data: S.past?.data }, now = warsaw();
  const data = await loadArchive(S.settings.repo, S.hubs, addHours(hourKey(now) + ':00', -BACK), now);
  if (S.past === mine) { mine.data = data; renderTable(); }
}
// Podpowiedź dla godziny pod kursorem lub palcem; kreska pokazuje tę samą godzinę we wszystkich wierszach.
function tlTip(el, ev) {
  const tip = $('tlTip'), cells = el && tl[el.dataset.tl], box = el?.getBoundingClientRect();
  document.querySelectorAll('.tl-cur').forEach(c => c.classList.toggle('hidden', !cells));
  tip.classList.toggle('hidden', !cells); if (!cells) return;
  const i = Math.max(0, Math.min(cells.length - 1, Math.floor((ev.clientX - box.left) / box.width * cells.length))), c = cells[i];
  const off = minimaAt(S.hubs.find(h => h.id === el.dataset.tl)).gustOn === false;
  const windLine = (n, v, m, end = '') => `<div>${n} ${f1(v)} m/s${m != null ? `, z pomiarów ${f1(m)} m/s (przeliczone na ${S.settings.altitude} m)` : ''}${end}</div>`;
  document.querySelectorAll('.tl-cur').forEach(x => { x.style.left = `${100 * i / cells.length}%`; x.style.width = `${100 / cells.length}%`; });
  tip.innerHTML = `<b>${dayLabel(c.time)} ${hh(c.time)}</b> ${c.level == null ? 'brak danych' : pill(c.level)}${c.text.map(t => `<div>${esc(t)}</div>`).join('')}
    ${windLine('wiatr stały', c.wind, c.measuredWind)}${windLine('porywy', c.gust, c.measured, off ? ', nie wchodzą do oceny' : '')}<div class="muted">${esc(c.from)}</div>`;
  const w = tip.offsetWidth, x = box.left + box.width * (i + .5) / cells.length;
  tip.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, x - w / 2))}px`;
  tip.style.top = `${box.top - tip.offsetHeight - 6 > 50 ? box.top - tip.offsetHeight - 6 : box.bottom + 6}px`;
}
document.addEventListener('pointerdown', e => { if (!e.target.closest('.tl')) tlTip(); });
window.addEventListener('scroll', () => tlTip(), { passive: true });
new ResizeObserver(() => fitLabels($('allTable'))).observe($('allTable'));

// ---------- raport okresu dla wszystkich lokalizacji ----------
function presetReport() {
  const t = store.getShift(), [n] = recentNights(warsaw(), t.from, t.to, 1);
  $('nFrom').value = n.from; $('nTo').value = n.to;
}
// Przyciski ostatnich 7 nocy biorą godziny z pól Od/Do.
function renderNights() {
  const f = $('nFrom').value, t = $('nTo').value;
  if (f && t) store.saveShift({ from: hh(f), to: hh(t) });
  const sh = store.getShift(), list = recentNights(warsaw(), sh.from, sh.to, 7);
  $('nights').innerHTML = list.map((n, i) => {
    const a = dayLabel(n.from), b = dayLabel(n.to);
    return `<button data-n="${i}" class="${n.from === f && n.to === t ? 'active' : ''}">${a === b ? a : `${a.slice(0, 2)}/${b.slice(0, 2)} ${a.slice(3)}`}</button>`;
  }).join('');
  $('nights').querySelectorAll('button').forEach(b => b.onclick = () => { const n = list[+b.dataset.n]; $('nFrom').value = n.from; $('nTo').value = n.to; renderNights(); runReport(); });
}

const MARK = { yes: '✓', no: '✕', ask: '?', none: '–' };
let repSeq = 0;
async function runReport() {
  const seq = ++repSeq, full = $('nTo').value, { err, from, to } = checkRange($('nFrom').value, full);
  if (err || (Date.parse(to) - Date.parse(from)) > 7 * 864e5) { S.rep = null; $('repOut').innerHTML = `<p class="c2">${err || 'Wybierz najwyżej 7 dni.'}</p>`; return; }
  const alt = S.settings.altitude, hubs = [...S.hubs];
  S.rep = { from, to };
  $('repOut').innerHTML = '<p class="muted">Pobieram dane dla wszystkich lokalizacji…</p>';
  const [archive, ...models] = await Promise.all([loadArchive(S.settings.repo, hubs, from, to), ...hubs.map(h => loadModel(h, from, to, S.settings.model).catch(e => e))]);
  if (seq !== repSeq) return;
  const errs = [...archive.errs], bad = models.find(m => m instanceof Error); if (bad) errs.push('model: ' + bad.message);
  const rows = hubs.map((h, i) => {
    const th = minimaAt(h), mh = models[i] instanceof Error ? [] : withPastIcing(h, models[i], archive.icing), obs = archiveObs(h, archive, mh, from, to, th, alt), rated = obs.filter(rates);
    return { loc: h, from, to, alt, rating: ratingName(), r: ratePeriod(mh, obs, from, to, th, alt), obsN: rated.length, obsNogo: rated.filter(o => o.a.level === 2).length };
  });
  if (bad) S.rep = null; // przy następnym wejściu spróbuj ponownie
  const n = k => rows.filter(x => x.r.verdict.key === k).length;
  $('repOut').innerHTML = `
    <p><b>${dayLabel(from)} ${hh(from)} – ${dayLabel(to)} ${hh(to)}</b>, do ${alt} m, model oceny: ${ratingName()}${to !== full ? ' (okres jeszcze trwa)' : ''}<br>
      Odwołanie uzasadnione: <b>${n('yes')}</b> · do wyjaśnienia: <b>${n('ask')}</b> · brak podstaw: <b>${n('no')}</b>${n('none') ? ` · za mało danych: <b>${n('none')}</b>` : ''}</p>
    ${errs.length ? `<p class="small c1">Nie udało się pobrać: ${esc(errs.join('; '))}. Ocena opiera się na pozostałych danych.</p>` : ''}
    ${rows.map((x, i) => { const r = x.r, v = r.verdict; return `<details class="ldet"><summary class="lrow">
      <div><b>${esc(x.loc.name)}</b><br><span class="ver ${v.key}">${MARK[v.key]} ${v.label}</span></div>
      ${hourStrip(r.hours, h => h.oLevel != null, h => h.oLevel != null ? ' (pomiar)' : h.level != null ? ' (model)' : '')}
      <div class="small"><b>${esc(v.text)}</b>${r.why.length ? `<br>Przeszkadzało: ${esc(whyText(r))}` : ''}<br><span class="${r.measured ? 'muted' : 'c1'}">${esc(basis(r))}</span>${r.differ ? `<br><span class="c1">${differ(r)}</span>` : ''}<br><span class="${icingNote(r.hours).warned ? 'c1' : 'muted'}">${icingNote(r.hours).text}${iceOut()}</span>${ownNote(x.loc, '<br>')}</div></summary>
      <div class="scroll"><table class="tbl"><tr><th>Godz.</th><th>Ocena</th><th>Model</th><th>Pomiary</th><th class="l">Przyczyny</th></tr>
      ${r.hours.map(h => `<tr class="${h.level == null ? '' : 'bg' + h.level}"><td>${dayLabel(h.time)} ${hh(h.time)}</td><td>${h.level == null ? '–' : pill(h.level)}</td><td>${LEVEL_NAME[h.mLevel] || '–'}</td><td>${LEVEL_NAME[h.oLevel] || '–'}</td>
        <td class="l small">${hourWhy(h)}</td></tr>`).join('')}</table></div>
      <div class="form"><button class="primary" data-ver="${i}">Zapisz weryfikację pilota</button><button class="ghost" data-full="${i}">Wszystkie pomiary</button></div></details>`; }).join('')}
    <p class="small muted">L = LOTNE, W = WARUNKOWO, N = NIELOTNE. Kropka oznacza godzinę z pomiarem do ${NEAR_KM} km. Ocena godziny to gorszy wynik z modelu i pomiarów, według obecnych minimów każdego obiektu. Odwołanie jest uzasadnione, gdy NIELOTNA była co najmniej połowa godzin.</p>`;
  $('repOut').querySelectorAll('[data-ver]').forEach(b => b.onclick = () => { S.hist = rows[+b.dataset.ver]; $('repDlg').showModal(); });
  $('repOut').querySelectorAll('[data-full]').forEach(b => b.onclick = () => { setLoc(rows[+b.dataset.full].loc); setRange(from, to); openTab('hist'); runHistory(); });
}
// Przyczyny godziny: z modelu i najgorsza z każdej stacji.
function hourWhy(h) {
  const by = new Map();
  for (const o of h.obs) if (o.a.level > 0 && !(by.get(o.station)?.a.level >= o.a.level)) by.set(o.station, o);
  return [h.model?.a.level ? `model: ${reasonsText(h.model.a)}` : '', ...[...by.values()].map(o => `${o.station}: ${reasonsText(o.a)}`)].filter(Boolean).map(esc).join('<br>');
}

async function saveReport() {
  const h = S.hist; if (!h) return;
  await store.addReport({
    pilot: $('rPilot').value, zgloszenie: $('rClaim').value, uwagi: $('rNote').value,
    lokalizacja: h.loc.name, lat: h.loc.lat.toFixed(4), lon: h.loc.lon.toFixed(4), od: h.from, do: h.to, wysokosc: h.alt, model_oceny: h.rating,
    model_lotne: h.r.cnt[0], model_warunkowo: h.r.cnt[1], model_nielotne: h.r.cnt[2],   // nazwy pól z v2.0, od v2.5 liczone łącznie z pomiarami
    pomiary: h.obsN, pomiary_nielotne: h.obsNogo, przyczyny: whyText(h.r), wniosek: conclusion(h.r)
  });
  $('rPilot').value = ''; $('rNote').value = '';
  renderReports();
  document.querySelector('[data-tab=rep]').click();
}

async function renderReports() {
  const rows = (await store.listReports()).reverse();
  $('repList').innerHTML = rows.length ? `<div class="scroll"><table class="tbl"><tr><th>Zapisano</th><th>Pilot</th><th>Zgłoszenie</th><th>Lokalizacja</th><th>Okres</th><th>Godziny L/W/N</th><th>Wniosek</th><th></th></tr>
    ${rows.map(r => `<tr><td>${r.created.slice(0, 16).replace('T', ' ')}</td><td class="l">${esc(r.pilot)}</td><td class="l">${esc(r.zgloszenie)}</td><td class="l">${esc(r.lokalizacja)}</td>
    <td>${esc(r.od.replace('T', ' '))} – ${esc(r.do.replace('T', ' '))}</td><td>${r.model_lotne}/${r.model_warunkowo}/${r.model_nielotne}</td><td class="l">${esc(r.wniosek)}${r.uwagi ? '<br><span class="muted">' + esc(r.uwagi) + '</span>' : ''}</td>
    <td><button class="danger" data-del="${r.id}">Usuń</button></td></tr>`).join('')}</table></div>` : '<p class="muted">Brak zapisanych weryfikacji. Kliknij lokalizację w raporcie powyżej i wybierz „Zapisz weryfikację pilota”.</p>';
  $('repList').querySelectorAll('[data-del]').forEach(b => b.onclick = async () => { await store.deleteReport(+b.dataset.del); renderReports(); });
}

// ---------- ustawienia ----------
const TH_LABELS = {
  windWarn: 'Wiatr – WARUNKOWO od [m/s]', windNogo: 'Wiatr – NIELOTNE od [m/s]', gustWarn: 'Porywy – WARUNKOWO od [m/s]', gustNogo: 'Porywy – NIELOTNE od [m/s]', gustOn: 'Porywy – uwzględniać w ocenie',
  precipWarn: 'Opad – WARUNKOWO od [mm/h]', precipNogo: 'Opad – NIELOTNE od [mm/h]', precipProbWarn: 'Prawdop. opadu – WARUNKOWO od [%]',
  tempMinNogo: 'Temp. min – NIELOTNE ≤ [°C]', tempMinWarn: 'Temp. min – WARUNKOWO ≤ [°C]', tempMaxWarn: 'Temp. max – WARUNKOWO ≥ [°C]', tempMaxNogo: 'Temp. max – NIELOTNE ≥ [°C]',
  spreadWarn: 'T–Td – kondensacja (WARUNKOWO) ≤ [°C]', icingTemp: 'Kondensacja – NIELOTNE przy temp. ≤ [°C] (oblodzenie)',
  humWarn: 'Wilgotność – WARUNKOWO od [%]', humNogo: 'Wilgotność – NIELOTNE od [%]', humOn: 'Wilgotność – uwzględniać powyżej 0°C', visWarn: 'Widzialność – WARUNKOWO < [m]', visNogo: 'Widzialność – NIELOTNE < [m]',
  nightIsWarn: 'Noc = WARUNKOWO'
};
// Własne minima obiektu w jednym zdaniu, żeby było widać, według czego liczona jest ocena.
function ownNote(hub, before) {
  const own = Object.entries(sync.ownMinima(hub)); if (!own.length) return '';
  const say = ([k, v]) => k === 'gustOn' ? (v ? 'porywy uwzględniane' : 'bez porywów, tylko wiatr stały')
    : k === 'humOn' ? (v ? 'wilgotność uwzględniana' : 'wilgotność do 100%, jeśli nie grozi oblodzenie')
    : typeof v === 'boolean' ? `${TH_LABELS[k]}: ${v ? 'tak' : 'nie'}` : TH_LABELS[k].replace(/\[(.+?)\]/, `${v} $1`);
  return `${before}<span class="muted">Własne minima: ${esc(own.map(say).join('; '))}.</span>`;
}
// ---------- wspólne minima i lokalizacje (settings.json, hubs.json na gałęzi data) ----------
let thDirty = false, syncBusy = null, thHub = ''; // thHub = id obiektu, którego minima są w formularzu; '' = wspólne
// Pod formularzem stoi stan tego, co jest w nim otwarte: wspólnych minimów albo listy lokalizacji (z minimami obiektów).
const status = { th: ['', 'muted'], hub: ['', 'muted'] };
const putMsg = (id, [text, cls]) => { $(id).textContent = text; $(id).className = 'small ' + cls; };
const showStatus = () => { putMsg('thStatus', thHub ? status.hub : status.th); putMsg('hubStatus', status.hub); };
const syncMsg = (text, cls = 'muted') => { status.th = [text, cls]; showStatus(); };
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
      S.settings.thresholds = data.thresholds; S.rep = null; store.saveSettings(S.settings);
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
  S.settings.thresholds = t; store.saveSettings(S.settings); thDirty = false; S.rep = null;
  store.saveSync({ updated: new Date().toISOString(), pending: true });
  syncMsg('Zapisuję…'); renderAll(); loadHubs();
  return syncThresholds();
}
async function doSyncHubs() {
  const repo = S.settings.repo, token = store.getToken();
  const msg = (t, c = 'muted') => { status.hub = [t, c]; showStatus(); };
  const unsent = all => all.some(h => h.u);                       // są zmiany poza listą startową
  const adopt = all => {
    if (sync.sameHubs(all, S.hubsAll)) return;
    setHubs(all); store.saveHubs(all); S.rep = null; drawHubs(); loadHubs();
    if (S.hours.length) renderAll();
    if (!thDirty) renderThresholds();
    if (!$('hubList').contains(document.activeElement)) renderHubList();
  };
  try {
    const { data } = await sync.pull(repo, token, sync.HUBS);
    adopt(sync.mergeHubs(data, S.hubsAll));
    let shared = data ? sync.sameHubs(data, S.hubsAll) : !unsent(S.hubsAll);
    if (!shared && token) { adopt(sync.mergeHubs(await sync.push(repo, token, sync.HUBS, r => sync.mergeHubs(r, S.hubsAll)), S.hubsAll)); shared = true; }
    if (shared) msg('Lokalizacje i ich minima są wspólne dla wszystkich urządzeń.', 'c0');
    else msg('Zmiany lokalizacji i ich minimów są tylko w tej przeglądarce. Aby trafiły na wszystkie, wklej klucz GitHub na tej stronie, pod minimami.', 'c1');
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
  store.saveHubs(S.hubsAll); S.rep = null; drawHubs(); renderHubList(); loadHubs();
  if (S.hours.length) renderAll();
  if (!thDirty) renderThresholds();
  return syncHubs();
}
const coord = (v, max) => { const n = Number(String(v).trim().replace(',', '.')); return String(v).trim() !== '' && Number.isFinite(n) && Math.abs(n) <= max ? n : null; };
function renderToken() {
  const on = !!store.getToken();
  $('ghOff').classList.toggle('hidden', on); $('ghOn').classList.toggle('hidden', !on);
}

function renderThresholds() {
  const hub = S.hubs.find(h => h.id === thHub); if (!hub) thHub = ''; // obiekt mógł zostać usunięty na innym urządzeniu
  const shared = S.settings.thresholds, t = hub ? sync.ownMinima(hub) : shared, word = v => v ? 'tak' : 'nie';
  $('thFor').innerHTML = `<option value="">Wspólne, dla wszystkich obiektów</option>` + S.hubs.map(h => `<option value="${h.id}" ${h.id === thHub ? 'selected' : ''}>${esc(h.name)}${Object.keys(sync.ownMinima(h)).length ? ' (własne)' : ''}</option>`).join('');
  $('thHint').textContent = hub ? 'Wpisz tylko to, co ma być inne niż we wspólnych minimach. Puste pole i „jak wspólne” oznaczają wspólną wartość.' : 'Obowiązują wszędzie, gdzie obiekt nie ma własnych. Aby ustawić własne, wybierz obiekt z listy.';
  $('thReset').textContent = hub ? 'Usuń własne minima' : 'Przywróć domyślne';
  $('thForm').innerHTML = Object.keys(DEFAULT_THRESHOLDS).map(k => {
    const own = hub && t[k] != null ? ' class="own"' : '';
    return typeof DEFAULT_THRESHOLDS[k] === 'boolean'
      ? `<label${own}>${TH_LABELS[k]}<select data-th="${k}">${hub ? `<option value="">jak wspólne (${word(shared[k])})</option>` : ''}${[true, false].map(v => `<option value="${v}" ${t[k] === v ? 'selected' : ''}>${word(v)}</option>`).join('')}</select></label>`
      : `<label${own}>${TH_LABELS[k]}<input type="number" step="any" data-th="${k}" value="${t[k] ?? ''}"${hub ? ` placeholder="wspólne: ${shared[k]}"` : ''}></label>`;
  }).join('');
  thDirty = false; showStatus();
}
function renderHubList() {
  $('hubList').innerHTML = S.hubs.map((h, i) => `<div class="form"><input data-hn="${i}" value="${esc(h.name)}" style="flex:1">
    <input data-hlat="${i}" value="${h.lat}" size="8"><input data-hlon="${i}" value="${h.lon}" size="8">
    <button class="ghost" data-hsave="${i}">Zapisz</button><button class="danger" data-hdel="${i}">Usuń</button></div>`).join('');
  const list = S.hubs; // lista z chwili rysowania: przyciski dotyczą właściwych wpisów także po synchronizacji w tle
  const val = (k, i) => $('hubList').querySelector(`[data-${k}="${i}"]`).value;
  $('hubList').querySelectorAll('[data-hsave]').forEach(b => b.onclick = () => {
    const i = +b.dataset.hsave, name = val('hn', i).trim(), lat = coord(val('hlat', i), 90), lon = coord(val('hlon', i), 180);
    if (!name || lat == null || lon == null) { putMsg('hubStatus', ['Nie zapisano. Podaj nazwę i poprawne współrzędne.', 'c2']); return; }
    const { min } = S.hubsAll.find(h => h.id === list[i].id) || {};
    changeHub({ id: list[i].id, name, lat, lon, ...(min ? { min } : {}) });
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
  if (b.dataset.tab === 'now') setTimeout(() => {
    const first = !map.getSize().x; map.invalidateSize();          // mapa startuje w ukrytej zakładce
    if (first) map.setView([S.loc.lat, S.loc.lon], map.getZoom());
  }, 50);
  if (b.dataset.tab === 'all') { renderTable(); loadPast(); }
  if (b.dataset.tab === 'rep') { renderReports(); renderNights(); if (!S.rep) runReport(); }
});
$('alt').oninput = e => { S.settings.altitude = +e.target.value; renderAll(); };
$('refreshBtn').onclick = () => load(true);
$('update').onclick = () => location.reload();
$('hPrevNight').onclick = presetNight;
$('hYesterday').onclick = presetYesterday;
$('hGo').onclick = runHistory;
$('nGo').onclick = () => { renderNights(); runReport(); };
$('rSave').onclick = e => { if (!$('rPilot').value) { e.preventDefault(); $('rPilot').focus(); return; } saveReport(); };
$('repCsv').onclick = async () => store.download('raporty_pilotow.csv', store.toCSV(await store.listReports()));
$('thSave').onclick = () => {
  const t = {};
  for (const i of document.querySelectorAll('[data-th]')) {
    if (thHub && i.value.trim() === '' && !i.validity.badInput) continue; // puste = jak wspólne
    if (i.tagName !== 'SELECT' && (i.value.trim() === '' || !Number.isFinite(+i.value))) { putMsg('thStatus', [`Nie zapisano. Wpisz liczbę w polu: ${TH_LABELS[i.dataset.th]}`, 'c2']); i.focus(); return; }
    t[i.dataset.th] = i.tagName === 'SELECT' ? i.value === 'true' : +i.value;
  }
  if (thHub) saveHubMinima(t); else saveThresholds(t);
};
function saveHubMinima(min) {
  thDirty = false; status.hub = ['Zapisuję…', 'muted'];
  changeHub({ ...S.hubsAll.find(h => h.id === thHub), min });
}
$('thForm').oninput = () => { thDirty = true; };
$('thFor').onchange = e => {
  if (thDirty && !confirm('Masz niezapisane zmiany minimów. Porzucić je?')) { e.target.value = thHub; return; }
  thHub = e.target.value; renderThresholds();
};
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
$('thReset').onclick = () => { if (thHub) return saveHubMinima({}); saveThresholds({ ...DEFAULT_THRESHOLDS }); renderThresholds(); };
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
renderRating();
initMap();
renderThresholds();
renderSettings();
presetNight(); presetReport();
$('footer').textContent = `Pogoda BSP v${APP_VERSION} · ${IMGW_ATTRIBUTION} · Open-Meteo.com`;
setLoc(store.getLoc() || S.hubs[0] || { name: 'Łódź', lat: 51.76, lon: 19.46 });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
