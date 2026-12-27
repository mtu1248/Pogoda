# CLAUDE.md — pogoda-app (v2.0.0)
Pełny opis projektu: `../CLAUDE.md`. Tu tylko zasady pracy z kodem.
- Bez kroku budowania: pliki serwowane wprost (GitHub Pages). Moduły ES w `js/`.
- Po zmianie kodu: podbij `APP_VERSION` (js/config.js) i `CACHE` (sw.js) razem; dodaj nowe pliki do `SHELL` w sw.js.
- Silnik oceny tylko w `js/assess.js` (bez DOM); testy: `node test/assess.test.mjs`.
- Zbieracz: `collector/` + `.github/workflows/collect.yml`, zapis na gałąź `data`.
- Dziennik: 2026-12-11 – v2.0.0 utworzona.
