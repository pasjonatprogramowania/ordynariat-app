# A-13 — Testy Android/WebView w CI

- **Typ:** testy
- **Priorytet:** P1
- **Warstwa:** android, testy, infra
- **Zależy od:** A-12
- **Blokuje:** wykrywanie regresji
- **Rozmiar:** L
- **Wymaga ADR:** nie (realizuje ADR-0033 pkt 7)
- **Etykiety:** `android`, `testy`, `P1`

## Problem

Testy nie pokrywają Android WebView:

- Playwright ma projekty Desktop Chrome, Desktop Safari, iPhone 13 (WebKit) i
  `chromium-offline`; brak projektu `Pixel`/Chromium z viewportem mobilnym.
- Jedyny test mobilny (`tests/unit/mobile/build-mobile.test.mjs`) sprawdza
  `toCordovaIndex`, nie `www/admin`, `www/documents`, `cordova.js` ani linki.
- Wszystkie znaleziska z audytu (PDF, linki, offline, sesja) przeszłyby przez
  CI niezauważone.
- iPhone/WebKit to zły model dla Android WebView: inne API, inne safe-area,
  inny `navigator.share`.

## Dowody w kodzie

| Miejsce | Co pokazuje |
| --- | --- |
| `playwright.config.ts:31-41` | brak projektu Android/Pixel |
| `tests/unit/mobile/build-mobile.test.mjs` | tylko transformacja HTML |
| `tests/e2e/` | brak testów Cordovy |
| `.github/workflows/ci.yml` | job e2e nie uruchamia Android WebView |

**Pewność:** potwierdzone (konfiguracja testów).

## Zakres

- [ ] Dodać projekt Playwright `Pixel 7` (Chromium) dla widoków mobilnych;
      nie zastępuje WebView, ale łapie layout i podstawowe API.
- [ ] Dodać test builda mobilnego:
      - `www/admin/index.html` istnieje i ma `cordova.js`,
      - `www/documents` istnieje (lub jawny profil bez dokumentów),
      - brak `sw.js`/manifestu w `www`,
      - ścieżki zasobów w `index.html` są względne,
      - `VITE_DEMO_ACCOUNTS` zgodne z profilem.
- [ ] Dodać testy jednostkowe dla:
      - `installCordovaLinkHandler` po `deviceready`/retry,
      - `online`/`offline` na `document`,
      - braku `attempts++` dla network w `writeQueue`,
      - izolacji sesji web/admin,
      - `resolveFeedOrigin` dla różnych originów,
      - `isPushSupported()` w Cordovie = false.
- [ ] Dodać checklistę manualną APK do `src-cordova/README.md` (PDF, linki,
      offline, Back, push) i wymagać jej przed release.
- [ ] Uruchamiać test builda w CI (bez Gradle, na samych plikach `www`).
- [ ] Nie dodawać testów wymagających fizycznego urządzenia do CI; to checklist.

## Poza zakresem

- Automatyczne uruchamianie emulatora Android w CI (kosztowne/flaky).
- Testy Appium/Detox.
- Testy iOS.

## Kryteria akceptacji

- [ ] `npx playwright test` ma projekt Pixel i przechodzi dla głównych widoków.
- [ ] Test builda wykrywa brak `admin/index.html`, brak `cordova.js`, brak
      `documents`, martwy `sw.js`.
- [ ] Testy jednostkowe pokrywają zachowania z audytu (lista wyżej).
- [ ] CI uruchamia test builda i Playwright Pixel.
- [ ] Checklista manualna jest w README i zawiera wynik do wklejenia w issue.
- [ ] Bramka jakości zielona.

## Plan testów

1. Celowo usuń `admin/index.html` — test ma failować.
2. Celowo usuń `cordova.js` z admina — test ma failować.
3. Uruchom Playwright Pixel na 390×844.
4. Uruchom testy jednostkowe na zmianach z A-03/A-04/A-05.
5. Sprawdź czas CI (nie wydłużyć ponad budżet).

## Ryzyka / uwagi

- Playwright Chromium nie jest Android WebView; nie zastępuje testu na
  urządzeniu. To sygnał wczesny, nie dowód.
- Testy builda nie mogą wymagać Gradle/Android SDK, jeśli mają działać w
  każdym jobie.
- Nie commituj wygenerowanego `www` jako fixture — buduj w teście.
