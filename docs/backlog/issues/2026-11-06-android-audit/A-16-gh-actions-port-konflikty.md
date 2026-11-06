# A-16 — GitHub Actions: port API na Androidzie i brak konfliktów Android↔web

- **Typ:** testy / CI
- **Priorytet:** P1
- **Warstwa:** android, infra, testy
- **Zależy od:** A-12, A-13
- **Blokuje:** wykrywanie regresji portów i równoległej pracy web/Android
- **Rozmiar:** L
- **Wymaga ADR:** nie (realizuje ADR-0033 pkt 7)
- **Etykiety:** `android`, `infra`, `testy`, `P1`

## Problem

CI nie ma żadnego joba Androida. W szczególności nikt nie sprawdza:

1. Czy APK został zbudowany z właściwym adresem API i portem
   (`VITE_PB_URL=http://10.0.2.2:8080` dla emulatora; `https://...` dla
   release).
2. Czy emulator rzeczywiście osiąga API przez `10.0.2.2:8080` (Caddy), a nie
   przez przypadkowy port.
3. Czy jednoczesne uruchomienie stosu Docker (web/admin/API/Caddy) i emulatora
   Androida nie powoduje konfliktu portów lub nadpisania artefaktów.
4. Czy build mobilny nie nadpisuje webowego `apps/web/dist` w taki sposób, że
   job webowy buduje PWA z `VITE_ROUTER_MODE=hash` i adresem emulatora.
5. Czy web pozostaje w history mode i na `http://localhost:8080`, a Android w
   hash mode i na `http://10.0.2.2:8080` — bez wzajemnego zanieczyszczenia.

To jest ryzyko procesowe: dziś „działa lokalnie”, bo ręcznie ustawiamy env i
kolejność buildów. W CI lub u innego dewelopera kolejność może się odwrócić.

## Dowody w kodzie

| Miejsce | Co pokazuje |
| --- | --- |
| `.github/workflows/ci.yml` | brak joba `android`/emulatora |
| `scripts/build-mobile.mjs:76-107` | build mobilny nadpisuje `apps/web/dist` i `src-cordova/www` |
| `apps/web/package.json` | `build:mobile` z `--base ./` |
| `infra/docker/docker-compose.override.yml` | Caddy 8080, API 8090, web/admin wewnętrznie 8080 |
| `src-cordova/config.xml` | `scheme=http`, `usesCleartextTraffic` |
| `scripts/build-mobile.mjs` | brak walidacji portu/URL poza schematem |

**Pewność:** potwierdzone (brak joba i współdzielony `dist`). Zachowanie
emulatora w GitHub Actions wymaga testu.

## Zakres

### 1. Job `android-build` (każdy PR, bez emulatora)

- [ ] Zbudować APK z env dev:
      `VITE_PB_URL=http://10.0.2.2:8080`, `VITE_ROUTER_MODE=hash`,
      `VITE_DEMO_ACCOUNTS=true`.
- [ ] Sprawdzić artefakt **bez uruchamiania Gradle w jobie web**:
      - `assets/www/index.html` istnieje,
      - `assets/www/admin/index.html` istnieje i zawiera `cordova.js`,
      - `assets/www/documents/` zawiera co najmniej jeden PDF,
      - `assets/www/sw.js`/manifest nie występują (albo jawny wyjątek),
      - `aapt dump badging` zwraca `pl.ordynariat.pielgrzym`,
      - `apksigner verify` przechodzi.
- [ ] Sprawdzić, że w zbudowanym JS mobilnym jest `#/` (hash) i adres
      `10.0.2.2:8080`, a nie `localhost:8080` jako API.
- [ ] Osobny job `build-web` ma pozostać w history mode i `localhost:8080`;
      nie współdzielić workspace z `android-build` (albo przebudować web po
      mobile).

### 2. Job `android-emulator` (nightly / manual / label, nie każdy PR)

- [ ] Uruchomić stos Docker z profilerem dev:
      `docker compose --env-file .env -f ... -f override up -d --build`.
- [ ] Poczekać na `healthy` Caddy/API/web/admin; sprawdzić:
      - `curl http://localhost:8080/healthz` → `ok`,
      - `curl http://localhost:8080/api/health` → 200,
      - `curl -H "Host: 10.0.2.2:8080" http://localhost:8080/api/health` → 200
        (dev Caddy przyjmuje dowolny Host).
- [ ] Sprawdzić zajętość portów przed startem: 8080, 8090, 8443, 5173, 5174.
      Konflikt = fail z czytelnym komunikatem (nie „port already allocated”).
- [ ] Uruchomić emulator (KVM, `reactivecircus/android-emulator-runner` lub
      równoważny) z `-dns-server 8.8.8.8,1.1.1.1`; zainstalować APK.
- [ ] Uruchomić aplikację, poczekać na WebView, sprawdzić:
      - brak `FATAL EXCEPTION` w `adb logcat`,
      - `adb shell dumpsys activity` pokazuje `pl.ordynariat.pielgrzym`,
      - screenshot jako artefakt,
      - opcjonalnie: `adb shell`/UI Automator potwierdza ekran logowania lub
        planu.
- [ ] Sprawdzić, że API jest osiągalne z emulatora: żądanie do
      `http://10.0.2.2:8080/api/health` (np. przez WebView devtools/ADB) i brak
      `ERR_CONNECTION_REFUSED`/CORS w logcat.
- [ ] Nie używać `adb reverse` w jobie, jeśli test ma sprawdzać ścieżkę
      `10.0.2.2`; jeśli używamy `adb reverse`, opisać to jako wariant.

### 3. Test współistnienia web + Android

- [ ] W jednym jobie (lub dwóch jobach z tym samym stosem) sprawdzić, że:
      - web `http://localhost:8080/` zwraca 200 i history mode,
      - APK używa `http://10.0.2.2:8080` i hash mode,
      - build mobilny nie zmienił `apps/web/dist` użytego przez web (osobny
        workspace lub rebuild),
      - porty 8080/8090 nie kolidują; Caddy i API są healthy.
- [ ] Dodać skrypt `scripts/check-mobile-artifact.mjs` (albo test jednostkowy),
      który sprawdza artefakt APK/`www` bez emulatora; job web ma używać
      osobnego `dist`.
- [ ] Udokumentować w `src-cordova/README.md` i ADR-0033, które joby są
      blocking, a które nightly.

## Poza zakresem

- Publikacja APK do sklepu.
- Testy iOS.
- Pełne E2E na emulatorze (login, mapa, offline) — to A-13/checklista manualna.
- Zmiana konfiguracji Caddy poza dev `Host`.

## Kryteria akceptacji

- [ ] `android-build` jest wymaganym jobem PR i failuje przy braku
      `admin/index.html`, `cordova.js`, `documents` lub złym `VITE_PB_URL`.
- [ ] `android-emulator` (nightly/manual) uruchamia APK, nie ma FATAL, API
      odpowiada na `10.0.2.2:8080`; artefakt screenshot/logcat jest dostępny.
- [ ] Test portów wykrywa zajęty 8080/8090 przed startem i nie maskuje błędu.
- [ ] Web job pozostaje history mode i `localhost:8080`; Android hash mode i
      `10.0.2.2:8080`; brak wzajemnego nadpisania `dist`.
- [ ] CI nie loguje sekretów ani danych osobowych; emulator nie ma dostępu do
      produkcyjnego API.
- [ ] Dokumentacja jobów i wymaganych sekretów jest w README/ADR.
- [ ] Bramka jakości zielona.

## Plan testów

1. Uruchom `android-build` na PR — sprawdź artefakt i czas.
2. Uruchom `android-emulator` manualnie; sprawdź logcat/screenshot/API.
3. Zajmij port 8080 na runnerze (np. `nc -l`) — job ma failować z komunikatem.
4. Zbuduj web po mobile w tym samym workspace — sprawdź, że web nie ma hash.
5. Powtórz z `VITE_PB_URL=https://...` w profilu release (jeśli A-08 gotowe).

## Ryzyka / uwagi

- Emulator w GitHub Actions jest wolny i podatny na flaky; dlatego nightly/manual,
  nie blocking PR. KVM wymaga odpowiedniego runnera.
- `reactivecircus/android-emulator-runner` to akcja zewnętrzna — przypiąć SHA i
  sprawdzić licencję/bezpieczeństwo (AGENTS § 7).
- Nie używać prawdziwych danych ani sekretów w jobie; API testowe z seedem.
- `docker compose down -v` usuwa wolumeny — w CI to OK, ale nie na lokalnym
  stosie deweloperskim.
- Test portów musi być odporny na IPv4/IPv6 (`localhost` vs `127.0.0.1`).
