# Pogoda BSP – uruchomienie

## 1. Wgranie na GitHub (jednorazowo)
1. Wejdź na https://github.com/new
2. Nazwa repo: `pogoda`, zaznacz **Public**, NIE zaznaczaj README. Kliknij **Create repository**.
3. Na stronie nowego repo kliknij **uploading an existing file**.
4. Przeciągnij całą zawartość folderu `pogoda-app` (pliki i foldery, łącznie z `.github`). Kliknij **Commit changes**.
   - Folder `.github` jest ukryty w Finderze: naciśnij Cmd+Shift+. żeby go zobaczyć.
5. Settings → Pages → Source: **Deploy from a branch**, Branch: **main**, folder **/ (root)** → Save.
6. Po 1–2 min aplikacja jest pod adresem: https://mtu1248.github.io/pogoda/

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
