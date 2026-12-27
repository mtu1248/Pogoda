# CLAUDE.md — pogoda-app (v2.1.1)
Pełny opis projektu: `../CLAUDE.md`. Tu tylko zasady pracy z kodem.
- Bez kroku budowania: pliki serwowane wprost (GitHub Pages). Moduły ES w `js/`.
- Po zmianie kodu: podbij `APP_VERSION` (js/config.js) i `CACHE` (sw.js) razem; dodaj nowe pliki do `SHELL` w sw.js.
- Silnik oceny tylko w `js/assess.js` (bez DOM); testy: `npm test`.
- Zbieracz: `collector/` + `.github/workflows/collect.yml`, zapis na gałąź `data`.
- Stacja Piotrków: dane są pod `/ATC/PartialTables` (strona `/atc` to pusta ramka), parser `collector/piotrkow.mjs`.
- Wspólne progi: `js/sync.js` ↔ `settings.json` na gałęzi `data`. Klucz GitHub tylko w localStorage przeglądarki, nigdy w repo.
- Dziennik: 2026-12-11 – v2.0.0 utworzona. 2026-12-27 – v2.1.0: stacja Piotrków, wspólne progi, kafel T–Td z alarmem; v2.1.1: czas telemetrii IMGW czytany jako UTC.
