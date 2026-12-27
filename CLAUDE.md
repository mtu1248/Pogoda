# CLAUDE.md — pogoda-app (v2.6.0)
Pełny opis projektu: `../CLAUDE.md`. Tu tylko zasady pracy z kodem.
- Bez kroku budowania: pliki serwowane wprost (GitHub Pages). Moduły ES w `js/`.
- Po zmianie kodu: podbij `APP_VERSION` (js/config.js) i `CACHE` (sw.js) razem; dodaj nowe pliki do `SHELL` w sw.js.
- Silnik oceny tylko w `js/assess.js` (bez DOM); testy: `npm test`.
- Zbieracz: `collector/` + `.github/workflows/collect.yml`, zapis na gałąź `data`.
- Stacja Piotrków: dane są pod `/ATC/PartialTables` (strona `/atc` to pusta ramka), parser `collector/piotrkow.mjs`.
- Źródła: METAR/TAF (`api.met.no`) i IMGW przeglądarka pobiera wprost; zbieracz to zapas i archiwum. Piotrków tylko przez zbieracz (HTTP bez CORS): aplikacja z kluczem uruchamia go przez `repository_dispatch` (`collect`), gdy odczyt ma ≥ 9 min.
- Telemetria IMGW: każde pole ma własną datę, `wiatr_poryw_10min` bywa sprzed tygodni – patrz `meteoToObs`. Wybór stacji (2 z wiatrem + 2 opadowe ≤ 25 km): `pickMeteo`. `suma_opadu` w synop jest narastająca, nie wchodzi do oceny.
- Powiadomienia o oknach lotnych: `collector/notify.mjs` (krok w collect.yml po zebraniu danych) liczy okna z `js/windows.js` i wysyła Web Push (`collector/webpush.mjs`, bez bibliotek). `push.json` na gałęzi `data` zapisuje tylko aplikacja (`js/notify.js`), `push-state.json` tylko zbieracz. Adresy urządzeń są w `push.json` zaszyfrowane (`js/pushbox.js`); klucz prywatny jest wyłącznie w sekrecie Actions `PUSH_KEY`. Dziennik Actions jest publiczny: nie wypisywać tam adresów. Zmianę i odwołanie okna potwierdza drugie sprawdzenie z rzędu.
- Ocena minionego okresu tylko w `js/history.js` (`ratePeriod`, `judge`, bez DOM): używają jej Historia i raport wszystkich lokalizacji. Godzina = gorsze z model + pomiary ≤ 40 km; koniec okresu jest wyłączny (06:00 → ostatnia 05:00); ≥ 50% godzin NIELOTNYCH = odwołanie uzasadnione. Puste godziny modelu to brak danych, nie LOTNE.
- Zakładka Wszystkie: `rateHubs()` liczy z już pobranych danych, `loadHubs()` pobiera. IMGW synop/meteo pobierane raz, całą listą.
- Nazwiska pilotów i treść weryfikacji tylko w IndexedDB, nigdy w repo (jest publiczne).
- W interfejsie mówimy „minima”, nie „progi” (w kodzie `thresholds`).
- Wspólne minima i lokalizacje: `js/sync.js` ↔ `settings.json` i `hubs.json` na gałęzi `data`. Usunięta lokalizacja zostaje jako `{id, del}`, inaczej wróciłaby z innej przeglądarki. Klucz GitHub tylko w localStorage przeglądarki, nigdy w repo.
- Dziennik: 2026-12-11 – v2.0.0 utworzona. 2026-12-27 – v2.1.0: stacja Piotrków, wspólne progi, kafel T–Td z alarmem; v2.1.1: czas telemetrii IMGW czytany jako UTC; v2.2.0: minima, kondensacja tylko ostrzega (NIELOTNE od 0°C w dół), 60 m, wspólne lokalizacje; v2.3.0: METAR/TAF wprost z MET Norway, archiwum METAR z IEM, odczyt Piotrkowa na żądanie, samoczynna aktualizacja aplikacji; v2.4.0: stacje opadowe IMGW, opad z telemetrii w ocenie; v2.4.1: poprawione numery 9 stacji synop (Wieluń był mylony z Jelenią Górą); v2.5.0: tabela wszystkich lokalizacji (teraz + 24 h), raport nocy dla wszystkich lokalizacji; v2.6.0: powiadomienia o oknach lotnych, aktualizacja pobiera pliki z pominięciem pamięci przeglądarki.
