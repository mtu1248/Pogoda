// Parser stacji lotniska Piotrków (EPPT, Aviomet MetNet). Dane są w tabelach pod /ATC/PartialTables,
// strona /atc to tylko ramka, która doczytuje je skryptem.
const clean = s => s.replace(/<[^>]+>/g, ' ').replace(/&deg;|&#176;/gi, '°').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const num = s => { const m = /([-−M]?)\s*(\d+(?:[.,]\d+)?)/.exec(s || ''); return m ? (m[1] ? -1 : 1) * Number(m[2].replace(',', '.')) : null; };

// "271200Z" -> ISO; miesiąc dobierany tak, żeby data nie wypadła w przyszłości.
export function metarTime(raw, now = new Date()) {
  const m = /\b(\d{2})(\d{2})(\d{2})Z\b/.exec(raw || ''); if (!m) return null;
  for (let back = 0; back < 3; back++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, +m[1], +m[2], +m[3]));
    if (d.getUTCDate() === +m[1] && d - now < 3600e3) return d.toISOString();
  }
  return null;
}

export function parsePiotrkow(html, now = new Date()) {
  const rows = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)]
    .map(r => [...r[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map(c => clean(c[1])));
  const row = re => rows.find(r => re.test(r[0] || '')) || [];
  const wind = re => { const r = row(re); return { dir: num(r[1]), kt: num(r[2]) }; };
  const raw = row(/^(METEO|METAR|SPECI)\b/)[0] || null;
  const out = {
    t: now.toISOString(), metarT: metarTime(raw, now),
    inst: wind(/^Inst/i), avg2: wind(/^2\s*AVG/i), avg10: wind(/^10\s*AVG/i),
    temp: num(row(/^Temperatura/i)[1]), dew: num(row(/pkt rosy/i)[1]),
    qfe: num(row(/^QFE/i)[1]), qnh: num(row(/^QNH/i)[1]), raw
  };
  if (out.temp == null && out.avg10.kt == null && out.avg2.kt == null) throw new Error('strona stacji nie zawiera pomiarów');
  return out;
}
