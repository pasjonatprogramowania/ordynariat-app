# ADR-0032: Aplikacja Android przez Cordova

- **Status:** Zatwierdzony
- **Data:** 2026-11-06
- **Decydenci:** właściciel produktu (polecenie 2026-11-06), agent implementujący
- **Dotyczy:** `src-cordova/`, `scripts/build-mobile.mjs`, `apps/web/vite.config.ts`, `apps/web/src/router/index.ts`, `apps/web/src/pwa/registerServiceWorker.ts`

## Kontekst

Aplikacja pielgrzyma jest SPA/PWA budowaną przez Vite i `@quasar/vite-plugin`
(ADR-0015, ADR-0020). Użytkownicy potrzebują instalowalnej aplikacji na Androida,
która działa z tym samym API i tym samym UI co wersja webowa.

Quasar CLI w trybie Cordova zakłada projekt Quasar CLI (`quasar.config.js`,
`src-cordova`, `quasar build -m cordova`). Ten projekt świadomie nie używa Quasar
CLI — buildem steruje Vite. Dodanie Quasar CLI oznaczałoby przebudowę struktury
źródeł i dwóch systemów budowania, czyli zmianę znacznie większą niż potrzebna.

Dokumentacja Quasar opisuje jednak sam projekt Cordova (`src-cordova`,
`config.xml`, `cordova platform add android`, `cordova build android`) niezależnie
od tego, co kopiuje do `www`. Tę część wykorzystujemy bezpośrednio.

## Decyzja

Przyjmujemy **Cordova jako cienki wrapper** wokół builda Vite, w katalogu
`src-cordova` zgodnym z konwencją Quasar:

1. `src-cordova` jest samodzielnym projektem Cordova (własny `package.json`,
   `config.xml`, `platforms/`, `www/` generowane).
2. Wersje: Cordova CLI 13, `cordova-android` 15.1.x, JDK 17+ (używamy JDK 21),
   Android SDK Platform 36, Build-Tools 36.0.0.
3. Skrypt `mobile:build` (usunięty, ADR-0147):
   - wymaga jawnego `VITE_PB_URL` (adres API widziany z telefonu/emulatora),
   - buduje `apps/web` przez `vite build --base ./` z `VITE_ROUTER_MODE=hash`,
   - kopiuje `apps/web/dist` do `src-cordova/www`,
   - zamienia w `index.html` ścieżki absolutne (`/icons`, `/fonts`,
     `/early-theme.js`) na względne i dokłada `cordova.js`,
   - uruchamia `cordova build android --debug`.
4. Router w buildzie mobilnym używa `createWebHashHistory` — pod `file://`
   history mode nie przeżywa reloadu ani deep-linku. Web/PWA pozostaje przy
   history mode (ADR-0007).
5. Service worker PWA nie jest rejestrowany, gdy działa Cordova; assets i tak
   są lokalne, a rejestracja z `file://` kończy się błędem.
6. Dla lokalnego HTTP (emulator: `http://10.0.2.2:8080`):
   - `android:usesCleartextTraffic="true"` w `config.xml`,
   - strona startowa z `http://localhost` (`scheme=http`), bo WebView blokuje
     żądania do API po HTTP z origin `https://localhost` jako mixed content,
   - wariant dev Caddy'ego przyjmuje dowolny `Host` (`APP_ADDRESS=:80` w
     `docker-compose.override.yml`), żeby emulator mógł użyć `10.0.2.2:8080`
     obok wersji webowej na `localhost:8080`.

   Produkcja musi używać HTTPS, `scheme=https` i wyłączonego cleartext.
7. Pluginy: `cordova-plugin-geolocation` („znajdź mnie” na mapie),
   `cordova-plugin-network-information` (stan sieci/offline) i
   `cordova-plugin-inappbrowser` (zewnętrzne linki i PDF w systemowej
   przeglądarce). Push natywny wymaga FCM/Firebase i nie jest częścią tego
   kroku; obecny push webowy (VAPID + Service Worker) nie działa w Cordovie.
8. Budujemy **debug APK**. Release wymaga keystore'a, którego nie trzymamy w
   repozytorium; podpisanie release to osobny, świadomy krok wdrożeniowy.
9. Panel organizatora (`apps/admin`) jest pakowany do APK pod
   `/admin/index.html` z routerem hash (`VITE_ROUTER_MODE=hash`), bo Cordova
   nie ma serwerowego fallbacku SPA dla history mode. Dzięki temu konto demo
   organizatora przechodzi do panelu w tej samej aplikacji i korzysta z tego
   samego API co aplikacja pielgrzyma.

## Konsekwencje

### Pozytywne

- Jeden build UI (Vite) dla PWA i Androida; brak duplikacji kodu.
- Cordova dostarcza gotowy WebView, cykl życia aplikacji i miejsce na przyszłe
  pluginy (kamera, powiadomienia, geolokalizacja).
- `src-cordova` jest zgodne z dokumentacją Quasar, więc późniejsze przejście na
  Quasar CLI (jeśli kiedyś będzie potrzebne) nie wymaga zmiany układu projektu.

### Negatywne / koszty

- Dwa systemy budowania: Vite (UI) i Cordova/Gradle (native). Build mobilny
  wymaga JDK 17+, Android SDK 36 i sieci do pobrania Gradle.
- Debug APK nie jest podpisany kluczem release - nie nadaje się do sklepu.
- APK zawiera też panel organizatora (+~2,5 MB). Oba SPA dzielą origin
  `http://localhost`, więc korzystają z tych samych kluczy sesji w
  `localStorage` - logowanie/wylogowanie w jednym dotyczy drugiego.
- Wersja mobilna nie korzysta z cache Service Workera; offline działa przez
  `localStorage` (przypięte pieśni, modlitwy, migawki dokumentów), a nie przez
  cache sieciowy PWA.
- `usesCleartextTraffic` jest włączone dla lokalnego HTTP; przed wydaniem
  produkcyjnym trzeba je wyłączyć.
- Brak własnych ikon/splashy Cordova w pierwszym kroku — domyślne zasoby
  Cordova; branding to osobne zadanie.

### Neutralne

- `src-cordova/www`, `platforms/` i `plugins/` są generowane i nie trafiają do
  repozytorium; wersjonowany jest `config.xml`, `package.json` i skrypty.
- Aplikacja mobilna jest przeznaczona dla pielgrzyma; panel organizatora
  pozostaje aplikacją webową.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Quasar CLI Cordova mode (`quasar build -m cordova`) | Wymaga `quasar.config.js` i struktury Quasar CLI; projekt używa Vite + `@quasar/vite-plugin`, więc to przebudowa builda, nie dodanie platformy. |
| Capacitor | Użytkownik wybrał Cordova; Capacitor zmienia model natywny i wymaga nowych zależności. |
| TWA / Bubblewrap | Wymaga publicznego HTTPS i nie daje pełnej kontroli nad WebView/cyklem życia; nie jest Cordova. |
| Aplikacja webowa bez wrappera | Brak instalacji z ikoną, brak pracy w tle i dostępu do przyszłych API natywnych. |

## Powiązane

- [ADR-0005](0005-pwa-offline-first.md) — offline-first i cache PWA
- [ADR-0007](0007-routing-history-mode.md) — history mode w web; hash w Cordovie
- [ADR-0015](0015-quasar-zamiast-vuetify.md) — Quasar 2 przez Vite plugin
- [ADR-0020](0020-vite-8-vue-devtools-mcp.md) — Vite 8
- [ADR-0033](0033-android-audit.md) — audyt zgodności Android i bramka jakości (A-01..A-16)
- [ADR-0034](0034-wielourzadzeniowa-edycja-admina.md) — współbieżna edycja w panelu organizatora
- `src-cordova/README.md` — instrukcja builda (plik usunięty, ADR-0147)
