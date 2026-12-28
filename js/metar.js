// Odczyt surowych depesz METAR. Bez DOM i bez sieci; używane też przez collector/.

// "271200Z" -> ISO; miesiąc dobierany tak, żeby data nie wypadła w przyszłości.
export function metarTime(raw, now = new Date()) {
  const m = /\b(\d{2})(\d{2})(\d{2})Z\b/.exec(raw || ''); if (!m) return null;
  for (let back = 0; back < 3; back++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, +m[1], +m[2], +m[3]));
    if (d.getUTCDate() === +m[1] && d - now < 3600e3) return d.toISOString();
  }
  return null;
}

// Depesza -> rekord w tym samym kształcie, który zapisuje zbieracz (wiatr w węzłach, obsTime w sekundach).
export function metarItem(line, now = new Date(), time = null) {
  const raw = line.replace(/\s*=\s*$/, '').replace(/^(METAR|SPECI)\s+(COR\s+)?/, '').trim();
  const id = /^([A-Z]{4})\s/.exec(raw), iso = time || metarTime(raw, now);
  if (!id || !iso || /\bNIL\b/.test(raw)) return null;
  const w = /\s(\d{3}|VRB)(\d{2,3})(?:G(\d{2,3}))?(KT|MPS)\b/.exec(raw), k = w?.[4] === 'MPS' ? 1 / 0.514444 : 1;
  const t = /\s(M?\d{2})\/(M?\d{2})?(?=\s|$)/.exec(raw), deg = s => s ? Number(s.replace('M', '-')) + 0 : null;
  return {
    icaoId: id[1], obsTime: Date.parse(iso) / 1000, temp: deg(t?.[1]), dewp: deg(t?.[2]),
    wdir: w && w[1] !== 'VRB' ? +w[1] : null, wspd: w ? w[2] * k : null, wgst: w?.[3] ? w[3] * k : null, rawOb: raw
  };
}

// Czy TAF obowiązuje: nie odwołany (CNL) i przed końcem ważności ("2806/2906", godzina końca bywa 24).
export function tafValid(raw, now = new Date()) {
  const m = /\s\d{4}\/(\d{2})(\d{2})\b/.exec(raw || '');
  if (!m || /\b(CNL|NIL)\b/.test(raw)) return false;
  const end = [-1, 0, 1].map(k => Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + k, +m[1], +m[2])).sort((a, b) => Math.abs(a - now) - Math.abs(b - now))[0];
  return end > +now;
}

// Najnowsza depesza każdego lotniska z kilku źródeł.
export function newestMetars(...lists) {
  const by = new Map();
  for (const m of lists.flat()) if (m && (!by.has(m.icaoId) || (m.obsTime || 0) > (by.get(m.icaoId).obsTime || 0))) by.set(m.icaoId, m);
  return [...by.values()];
}
