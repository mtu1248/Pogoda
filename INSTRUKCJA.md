# Pogoda BSP – uruchomienie

## 1. Wgranie na GitHub (jednorazowo)
1. Wejdź na https://github.com/new
2. Nazwa repo: `pogoda`, zaznacz **Public**, NIE zaznaczaj README. Kliknij **Create repository**.
3. Na stronie nowego repo kliknij **uploading an existing file**.
4. Przeciągnij całą zawartość folderu `pogoda-app` (pliki i foldery, łącznie z `.github`). Kliknij **Commit changes**.
   - Folder `.github` jest ukryty w Finderze: naciśnij Cmd+Shift+. żeby go zobaczyć.
5. Settings → Pages → Source: **Deploy from a branch**, Branch: **main**, folder **/ (root)** → Save.
6. Po 1–2 min aplikacja jest pod adresem: https://mtu1248.github.io/Pogoda/ (wielkie P)

## 2. Włączenie zbierania danych (METAR, IMGW, Piotrków)
1. W repo: zakładka **Actions** → jeśli trzeba, kliknij **I understand… enable**.
2. Po lewej **Zbieranie danych pogodowych** → **Run workflow** → **Run workflow**.
3. Po ok. minucie powinna powstać gałąź `data`. Od tej chwili dane zbierają się co 15 min (GitHub bywa spóźniony 5–20 min).

## 3. Instalacja
- **Mac**: otwórz adres w Safari → menu **Plik → Dodaj do Docka**.
- **iPhone**: Safari → **Udostępnij** → **Do ekranu początkowego**.

## Test lokalny (bez GitHuba)
W Terminalu w folderze `pogoda-app`: `python3 -m http.server 8080`, potem http://localhost:8080
(METAR/TAF pojawią się dopiero, gdy działa zbieracz na GitHubie.)

## Wspólne minima i lokalizacje na wszystkich urządzeniach
Odczyt działa wszędzie sam. Zapis trzeba raz włączyć w każdej przeglądarce, w której zmieniasz minima albo lokalizacje:
1. Zaloguj się na GitHub i otwórz https://github.com/settings/personal-access-tokens/new?name=Pogoda&expires_in=366&contents=write
2. **Repository access** → **Only select repositories** → wybierz `pogoda`.
3. W **Permissions** sprawdź, że jest **Contents: Read and write**.
4. Kliknij **Generate token** i skopiuj klucz (`github_pat_…`).
5. W aplikacji: **Ustawienia** → pole pod minimami → wklej → **Połącz**.
Klucza nikomu nie wysyłaj. Po roku wygaśnie i trzeba utworzyć nowy.

## Zbieranie danych przez całą dobę (cron-job.org)
1. Klucz: https://github.com/settings/personal-access-tokens/new?name=Pogoda-zbieranie&expires_in=366&actions=write → **Only select repositories** → `pogoda` → **Generate token** → skopiuj. To osobny klucz (tylko **Actions**), inny niż w aplikacji.
2. Załóż konto na https://console.cron-job.org/signup i utwórz zadanie.
3. Adres: `https://api.github.com/repos/mtu1248/pogoda/actions/workflows/collect.yml/dispatches`, co 15 minut.
4. Zaawansowane: metoda **POST**, treść `{"ref":"main"}`, nagłówki `Authorization` = `Bearer <klucz>`, `Accept` = `application/vnd.github+json`.

## Powiadomienia o oknie lotnym
Najpierw na Macu (potrzebny klucz GitHub wklejony w aplikacji):
1. Aplikacja → **Ustawienia** → **Powiadomienia o oknie lotnym** → **Skonfiguruj powiadomienia** → **Kopiuj klucz**.
2. Otwórz https://github.com/mtu1248/pogoda/settings/secrets/actions/new, w polu **Name** wpisz `PUSH_KEY`, w polu **Secret** wklej klucz, kliknij **Add secret**.
3. W aplikacji kliknij **Włącz na tym urządzeniu**, zezwól na powiadomienia, potem **Wyślij próbne**.
Na iPhonie: otwórz aplikację z ikony na ekranie początkowym → Ustawienia → wklej klucz GitHub pod minimami (jeśli go tam nie ma) → **Włącz na tym urządzeniu** → **Wyślij próbne**.
