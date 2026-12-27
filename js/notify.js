// Karta „Powiadomienia o oknie lotnym” w Ustawieniach. Wysyła zbieracz (collector/notify.mjs), tu tylko zapis urządzenia i ustawień.
import * as store from './store.js';
import * as sync from './sync.js';
import { cleanPush } from './windows.js';
import { newKeys, seal, subId, b64, unb64 } from './pushbox.js';

const FILE = {
  file: 'push.json', message: 'powiadomienia',
  parse: j => (j?.key && j.box ? { key: j.key, box: j.box, conf: cleanPush(j.conf), subs: j.subs && typeof j.subs === 'object' ? j.subs : {} } : null),
  dump: d => ({ v: 1, key: d.key, box: d.box, conf: cleanPush(d.conf), subs: d.subs })
};
const STATE = { file: 'push-state.json', parse: j => j };
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const when = iso => new Date(iso).toLocaleString('pl-PL', { timeZone: 'Europe/Warsaw', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const ERR = {
  'no-secret': 'Na GitHubie brakuje sekretu PUSH_KEY. Jeśli nie masz już skopiowanego klucza, utwórz nowy.',
  'bad-secret': 'Sekret PUSH_KEY na GitHubie nie pasuje do tej aplikacji. Utwórz nowy klucz i podmień go.',
  forecast: 'Przy ostatnim sprawdzeniu nie udało się pobrać prognozy dla części lokalizacji.',
  send: 'Ostatnie powiadomienie nie doszło do żadnego urządzenia. Zbieracz spróbuje ponownie.'
};
const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

let S, box, P = null, secret = '', busy = false, note = ['', 'muted'];
const repo = () => S.settings.repo, token = () => store.getToken();
const write = make => sync.push(repo(), token(), FILE, make).then(d => { P = d; });

const mySub = async () => supported() ? (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription()) || null : null;

async function status() {
  const [p, st, sub] = await Promise.all([sync.pull(repo(), token(), FILE), sync.pull(repo(), token(), STATE).catch(() => ({ data: null })), mySub().catch(() => null)]);
  P = p.data;
  const id = sub && await subId(sub.endpoint), sameKey = sub && P && (!sub.options?.applicationServerKey || b64(sub.options.applicationServerKey) === P.key);
  return { st: st.data, id, on: !!(P && sameKey && P.subs[id] && !st.data?.dead?.includes(id)) };
}

export async function render() {
  if (busy) return;
  let x; try { x = await status(); } catch (e) { box.innerHTML = `<h3>Powiadomienia o oknie lotnym</h3><p class="small c1">Nie udało się sprawdzić ustawień: ${esc(e.message)}.</p>`; return; }
  const { st, on } = x, c = cleanPush(P?.conf ?? { alt: S.settings.altitude }), newUrl = `https://github.com/${repo()}/settings/secrets/actions/new`;
  const hrs = (id, v) => `<select id="${id}">${[...Array(24).keys()].map(h => `<option value="${h}" ${h === v ? 'selected' : ''}>${String(h).padStart(2, '0')}:00</option>`).join('')}</select>`;
  let device;
  if (!P) device = '';
  else if (!supported()) device = `<p class="small c1">Ta przeglądarka nie obsługuje powiadomień. Na iPhonie otwórz aplikację z ikony na ekranie początkowym (Safari → Udostępnij → Do ekranu początkowego).</p>`;
  else if (on) device = `<p class="small c0">✓ To urządzenie dostaje powiadomienia.</p><div class="form"><button id="pTest" class="ghost">Wyślij próbne</button><button id="pOff" class="ghost">Wyłącz tutaj</button></div>`;
  else if (Notification.permission === 'denied') device = `<p class="small c1">Powiadomienia są zablokowane w ustawieniach systemu. Zezwól na nie dla „Pogoda BSP” i wróć tutaj.</p>`;
  else device = `<div class="form"><button id="pOn" class="primary">Włącz na tym urządzeniu</button></div>`;
  const keyStep = secret ? `<div class="spread sp1"><div class="spi"><strong>Krok 1. Wklej klucz na GitHubie</strong>
      <span>Klucz pokazuje się tylko teraz. Skopiuj go, kliknij „Otwórz GitHub”, w polu <b>Name</b> wpisz <b>PUSH_KEY</b>, w polu <b>Secret</b> wklej klucz i kliknij <b>Add secret</b>.</span>
      <span class="form"><button id="pCopy" class="primary">Kopiuj klucz</button><a href="${newUrl}" target="_blank" rel="noopener">Otwórz GitHub</a></span></div></div>` : '';
  box.innerHTML = `<h3>Powiadomienia o oknie lotnym</h3>
    <p class="small muted">Aplikacja co 15 minut sprawdza prognozę i pomiary dla lokalizacji i wysyła powiadomienie, gdy zbliża się okno LOTNE, a także gdy ogłoszone okno się przesunie albo zniknie. Działa też przy zamkniętej aplikacji.</p>
    ${!token() ? '<p class="small c1">Najpierw wklej w tej przeglądarce klucz GitHub (wyżej, pod minimami).</p>' : ''}
    ${!P ? `<div class="form"><button id="pStart" class="primary" ${token() ? '' : 'disabled'}>Skonfiguruj powiadomienia</button></div>` : keyStep + device}
    ${P && st?.error && !secret ? `<p class="small c1">${esc(ERR[st.error] || st.error)}</p>` : ''}
    <p class="small ${note[1]}" id="pMsg">${esc(note[0])}</p>
    ${P ? `<div class="thgrid">
      <label>Najkrótsze okno [h] <input type="number" id="pMin" min="1" max="24" value="${c.min}"></label>
      <label>Uprzedź najwcześniej [h przed] <input type="number" id="pLead" min="1" max="48" value="${c.lead}"></label>
      <label>Wysokość lotu [m] <input type="number" id="pAlt" min="10" max="120" value="${c.alt}"></label>
      <label>Cisza nocna <select id="pQuiet"><option value="1">tak</option><option value="0" ${c.quiet ? '' : 'selected'}>nie</option></select></label>
      <label>Cisza od ${hrs('pQF', c.quietFrom)}</label><label>Cisza do ${hrs('pQT', c.quietTo)}</label></div>
      <div class="phubs">${S.hubs.map(h => `<label><input type="checkbox" data-ph="${h.id}" ${c.off.includes(h.id) ? '' : 'checked'}> ${esc(h.name)}</label>`).join('')}</div>
      <div class="form"><button id="pSave" class="primary">Zapisz</button><button id="pNew" class="ghost">Utwórz nowy klucz</button></div>
      <p class="small muted">Ustawienia są wspólne dla wszystkich urządzeń. Liczą się wspólne minima i model prognozy z przeglądarki, w której klikasz „Zapisz”.
      ${st?.t ? `Ostatnie sprawdzenie: ${when(st.t)}.` : ''} ${st?.last ? `Ostatnie powiadomienie: ${when(st.last.t)}, ${esc(st.last.body)}` : ''}</p>` : ''}`;
  const on_ = (id, fn) => { const b = box.querySelector('#' + id); if (b) b.onclick = fn; };
  on_('pStart', () => act('Tworzę klucz…', async () => { await makeKeys(false); return ''; }));
  on_('pNew', () => { if (confirm('Utworzyć nowy klucz? Trzeba będzie podmienić PUSH_KEY na GitHubie i ponownie włączyć powiadomienia na każdym urządzeniu.')) act('Tworzę klucz…', async () => { await makeKeys(true); return ''; }); });
  on_('pCopy', async () => { try { await navigator.clipboard.writeText(secret); say('Skopiowano. Teraz wklej klucz na GitHubie.', 'c0'); } catch { prompt('Skopiuj klucz:', secret); } });
  on_('pOn', enable);
  on_('pOff', () => act('Wyłączam…', async () => { const s = await mySub(), id = await subId(s.endpoint); await write(r => { const { [id]: _, ...subs } = r.subs; return { ...r, subs }; }); await s.unsubscribe(); return 'Wyłączone na tym urządzeniu.'; }));
  on_('pTest', () => act('Proszę zbieracz o próbne powiadomienie, potrwa ok. minuty…', () => test(x.id)));
  on_('pSave', save);
}
function say(t, cls = 'muted') { note = [t, cls]; const m = box.querySelector('#pMsg'); if (m) { m.textContent = t; m.className = 'small ' + cls; } }
async function act(start, fn) {
  if (busy) return; busy = true; say(start);
  box.querySelectorAll('button').forEach(b => b.disabled = true);
  try { note = [await fn(), 'c0']; } catch (e) { note = [`Nie udało się: ${e.message}.`, 'c2']; }
  busy = false; await render();
}

async function makeKeys(replace) {
  const k = await newKeys();
  await write(r => {
    if (r && !replace) return r; // ktoś skonfigurował w międzyczasie na innym urządzeniu
    return { key: k.key, box: k.box, conf: r?.conf ?? { alt: S.settings.altitude, model: S.settings.model }, subs: {} };
  });
  if (P.key === k.key) secret = k.secret;
}

// Zgoda i subskrypcja muszą ruszyć od razu po kliknięciu (wymóg Safari), zapis na GitHub dopiero potem.
function enable() {
  const ask = Notification.requestPermission();
  act('Włączam…', async () => {
    if (await ask !== 'granted') throw new Error('brak zgody na powiadomienia');
    if (!token()) throw new Error('najpierw wklej klucz GitHub pod minimami');
    const reg = await navigator.serviceWorker.ready, old = await reg.pushManager.getSubscription();
    if (old) await old.unsubscribe();
    const j = (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: unb64(P.key) })).toJSON();
    const id = await subId(j.endpoint), oldId = old && await subId(old.endpoint), key = P.key;
    const sealed = await seal(P.box, { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth });
    await write(r => {
      if (r?.key !== key) throw new Error('klucz powiadomień zmienił się w międzyczasie, spróbuj ponownie');
      const subs = { ...r.subs, [id]: sealed }; if (oldId && oldId !== id) delete subs[oldId];
      return { ...r, subs };
    });
    return 'Włączone. Kliknij „Wyślij próbne”, aby sprawdzić.';
  });
}

function save() {
  const v = id => +box.querySelector('#' + id).value, lim = (id, lo, hi) => Number.isInteger(v(id)) && v(id) >= lo && v(id) <= hi;
  if (!lim('pMin', 1, 24) || !lim('pLead', 1, 48) || !lim('pAlt', 10, 120)) return say('Nie zapisano. Okno: 1–24 h, uprzedzenie: 1–48 h, wysokość: 10–120 m.', 'c2');
  const conf = { min: v('pMin'), lead: v('pLead'), alt: v('pAlt'), quiet: v('pQuiet') === 1, quietFrom: v('pQF'), quietTo: v('pQT'), model: S.settings.model,
    off: [...box.querySelectorAll('[data-ph]')].filter(i => !i.checked).map(i => i.dataset.ph) };
  act('Zapisuję…', async () => { await write(r => ({ ...r, conf })); return 'Zapisane dla wszystkich urządzeń.'; });
}

async function test(id) {
  const t0 = new Date(Date.now() - 60000).toISOString();
  const r = await fetch(`https://api.github.com/repos/${repo()}/dispatches`, {
    method: 'POST', headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ event_type: 'collect', client_payload: { test: id } })
  });
  if (!r.ok) throw new Error(`GitHub HTTP ${r.status}`);
  for (const s of [20, 10, 10, 15, 20, 30, 40]) {
    await new Promise(z => setTimeout(z, s * 1000));
    const st = (await sync.pull(repo(), token(), STATE).catch(() => null))?.data;
    if (!st || st.t < t0) continue;
    if (st.error === 'no-secret' || st.error === 'bad-secret') throw new Error(ERR[st.error].replace(/\.$/, ''));
    if (st.test?.id === id && st.test.t >= t0) { if (st.test.ok) { secret = ''; return 'Wysłane. Powiadomienie powinno już być na ekranie.'; } throw new Error('usługa powiadomień odrzuciła wysyłkę; wyłącz i włącz powiadomienia na tym urządzeniu'); }
  }
  throw new Error('zbieracz nie odpowiedział w 2,5 minuty, spróbuj ponownie');
}

export function initNotify(state) {
  S = state; box = document.getElementById('pushCard');
  document.querySelector('[data-tab=set]').addEventListener('click', () => render());
}
