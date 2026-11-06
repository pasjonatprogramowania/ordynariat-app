# ADR-0033: Audyt zgodności wersji Android (Cordova) — bramka jakości i zakres napraw

- **Status:** Zatwierdzony
- **Data:** 2026-11-06
- **Decydenci:** właściciel produktu (polecenie zapisania audytu), zespół Android
- **Dotyczy:** `apps/web`, `apps/admin`, `packages/api-client`, `src-cordova`, `scripts/build-mobile.mjs`, [ADR-0032](0032-cordova-android.md), [ADR-0034](0034-wielourzadzeniowa-edycja-admina.md)

## Kontekst

Aplikacja pielgrzyma i panel organizatora są pakowane przez Cordova do APK
(ADR-0032). Wersja webowa i Android dzielą ten sam kod `apps/web` i
`packages/api-client`, ale działają w różnych warunkach:

- web: Caddy/nginx, HTTPS lub `http://localhost:8080`, history mode, service
  worker, pełny Chrome;
- Android: WebView, `http://localhost/index.html`, hash mode, brak service
  workera, pluginy Cordovy, systemowa przeglądarka dla linków zewnętrznych.

Po uruchomieniu APK w emulatorze i połączeniu go z PocketBase w Dockerze
wykonaliśmy audyt zgodności. Audyt był **wyłącznie read-only**: cztery niezależne
sesje agentów na modelu `opencode-go/deepseek-v4.1-flash#max` czytały kod,
konfigurację Cordovy i źródła cordova-android 15.1.0. Nie zmieniono żadnego
pliku produkcyjnego.

Audyt objął cztery obszary:

1. API przeglądarki i offline w Android WebView.
2. Nawigację, linki zewnętrzne i panel organizatora w APK.
3. Sieć, uwierzytelnianie, sesję i push.
4. Konfigurację Cordovy, build mobilny i UI mobilne.

Wynik: aplikacja **uruchamia się i podstawowe ścieżki działają** (logowanie
demo w obecnym APK, lista modlitw, mapa, panel organizatora pod
`/admin/index.html`), ale istnieje grupa miejsc, które w terenie mogą zawieść
lub doprowadzić do utraty danych. Audyt nie jest deklaracją gotowości
produkcyjnej.

## Decyzja

Przyjmujemy, że **wersja Android pozostaje wersją preview do czasu zamknięcia
issue A-01..A-16** z `docs/backlog/issues/2026-11-06-android-audit/`.
Wydanie produkcyjne (sklep, fizyczne urządzenia pielgrzymów) wymaga
zamknięcia co najmniej pozycji oznaczonych P0/P1 oraz wykonania testu na
urządzeniu.

Przyjmujemy następujące zasady naprawy:

1. **Dokumenty i pliki.** W APK nie osadzamy PDF w `<iframe>` i nie kierujemy
   lokalnych ścieżek `/documents/...` do systemowej przeglądarki przez
   `http://localhost`. Dokument ma być otwierany przez natywny mechanizm
   (FileProvider/`ACTION_VIEW`) albo przez publiczny HTTPS. Pobieranie ICS/CSV
   i `<a download>` nie może kończyć się cichym brakiem pliku ani fałszywym
   komunikatem o sukcesie.
2. **Linki zewnętrzne.** Mostek InAppBrowser instalujemy po `deviceready` i
   ponawiamy przy pierwszym kliknięciu. `webcal:` jest albo obsługiwany przez
   `allow-intent`, albo zastąpiony linkiem HTTPS/ICS. Panel admina dostaje ten
   sam mostek co aplikacja pielgrzyma.
3. **Offline.** Reakcja na sieć nie może opierać się wyłącznie na
   `window.addEventListener('online'/'offline')`, bo plugin Cordovy wysyła
   zdarzenia na `document` i bez bąbelkowania. Kolejka zapisów nie może
   zwiększać limitu prób przy błędach sieci, nie może być czyszczona przy 401
   ani przy wylogowaniu, a flush nie może wystartować przed odtworzeniem
   sesji.
4. **Sesja.** Logowanie na wielu urządzeniach jest dozwolone; sesje są
   niezależne. Wylogowanie na jednym urządzeniu nie wylogowuje pozostałych —
   tego nie obiecujemy. Współdzielenie kluczy `ordynariat:token` między
   aplikacją pielgrzyma i panelem admina w jednym origin APK jest błędem i
   wymaga rozdzielenia (issue A-05).
5. **Współbieżna edycja.** Samo zalogowanie na drugim urządzeniu nie psuje
   danych, ale brak wykrywania konfliktów i brak odświeżania może doprowadzić
   do nadpisania zmian. Obowiązuje [ADR-0034](0034-wielourzadzeniowa-edycja-admina.md):
   mutacje administracyjne wymagają atomowego wykrywania konfliktu (409) i
   jawnego zachowania przy konflikcie; last-write-wins bez ostrzeżenia jest
   niedopuszczalny.
6. **Release.** Build mobilny musi mieć dwa warianty: dev (HTTP/cleartext,
   emulator) i release (HTTPS, bez cleartext, CSP, własny `versionCode`,
   podpis release). `usesCleartextTraffic=true` i `scheme=http` nie mogą być
   jedynym wariantem w repozytorium.
7. **Testy.** Testy webowe nie wystarczają. Wymagany jest projekt Playwright
   dla `Pixel`/Chromium, test builda mobilnego (obecność `www/admin/index.html`,
   `www/documents`, `cordova.js`, brak martwego `sw.js`) oraz checklista
   manualna na urządzeniu/emulatorze. CI ma też sprawdzać port API używany
   przez Androida (`10.0.2.2:8080`) i brak konfliktów z równoległym webem
   (`localhost:8080`) — issue A-16.

## Znaleziska i przypisane issue

Pełne opisy, dowody `plik:linia`, kryteria akceptacji i plan testów są w
[`docs/backlog/issues/2026-11-06-android-audit/`](../backlog/issues/2026-11-06-android-audit/README.md).
Poniższa tabela jest indeksem, nie duplikatem treści.

| ID | Priorytet | Obszar | Znalezisko | Issue |
| --- | --- | --- | --- | --- |
| A-01 | P0 | Dokumenty | PDF w `<iframe>` jest pusty; lokalne PDF-y przez `_system` trafiają na `http://localhost`; `<a download>` jest ignorowane | [A-01](../backlog/issues/2026-11-06-android-audit/A-01-dokumenty-pdf.md) |
| A-02 | P0 | Pliki/kalendarz | ICS/CSV przez `download`/`blob:`, `webcal:`, udostępnianie linków `http://localhost` | [A-02](../backlog/issues/2026-11-06-android-audit/A-02-pobieranie-ics-csv-share.md) |
| A-03 | P0 | Linki | `installCordovaLinkHandler()` przed `deviceready`, brak retry, panel admina bez `cordova.js` | [A-03](../backlog/issues/2026-11-06-android-audit/A-03-inappbrowser-deviceready.md) |
| A-04 | P0 | Offline | `online`/`offline` na `window` zamiast `document`, brak `pause`/`resume`, limity prób, czyszczenie kolejki przy 401 | [A-04](../backlog/issues/2026-11-06-android-audit/A-04-kolejka-offline-siec.md) |
| A-05 | P0 | Sesja | Wspólne klucze sesji i cache dla web/admin w APK; logout/401 w adminie czyści sesję i offline pielgrzyma | [A-05](../backlog/issues/2026-11-06-android-audit/A-05-sesja-web-admin.md) |
| A-06 | P1 | OTP/demo | OTP tylko w `sessionStorage`; brak guardu po zabiciu procesu; `VITE_DEMO_ACCOUNTS` nie jest przekazywane przez build mobilny | [A-06](../backlog/issues/2026-11-06-android-audit/A-06-otp-demo.md) |
| A-07 | P0 | Kalendarz | Feed iCal wskazuje wewnętrzny origin API (`localhost`/`10.0.2.2`) | [A-07](../backlog/issues/2026-11-06-android-audit/A-07-ical-public-origin.md) |
| A-08 | P1 | Bezpieczeństwo | `scheme=http` i cleartext na stałe; brak CSP w APK; zbyt szeroki `allow-intent` | [A-08](../backlog/issues/2026-11-06-android-audit/A-08-release-https-csp.md) |
| A-09 | P1 | Release | `versionCode=1`, podpis debug, brak wariantu release; `GPS_REQUIRED=true` | [A-09](../backlog/issues/2026-11-06-android-audit/A-09-release-podpis-versioncode-gps.md) |
| A-10 | P1 | UI mobilne | `dense` łamie 44×44 px; zagnieżdżony `QPage`; sprzętowy Back nie zamyka dialogów; tabele admina desktopowe | [A-10](../backlog/issues/2026-11-06-android-audit/A-10-ui-mobilne.md) |
| A-11 | P1 | Push | Push webowy niedostępny w Cordovie; karta bez treści; `serviceWorker.ready` bez timeoutu | [A-11](../backlog/issues/2026-11-06-android-audit/A-11-push.md) |
| A-12 | P1 | Build | Admin bez transformacji `cordova.js`; brak `documents` nie zatrzymuje builda; martwy `sw.js`/manifest w `www` | [A-12](../backlog/issues/2026-11-06-android-audit/A-12-build-integrity.md) |
| A-13 | P1 | Testy | Brak projektu Android/WebView w Playwright; brak testu builda pod kątem admina, dokumentów i linków | [A-13](../backlog/issues/2026-11-06-android-audit/A-13-testy-android.md) |
| A-14 | P2 | Porządki | Plugin network-information nieużywany; komentarze o `file://` nieaktualne; admin hash edge-case; martwe pliki PWA | [A-14](../backlog/issues/2026-11-06-android-audit/A-14-sprzatanie.md) |
| A-15 | P0 | Wiele urządzeń | Brak wspólnej strategii konfliktu; częściowy, nieatomowy `expectedUpdatedAt`; brak odświeżania na fokus; różny kontekst pielgrzymki per urządzenie | [A-15](../backlog/issues/2026-11-06-android-audit/A-15-wielourzadzeniowa-edycja.md) |
| A-16 | P1 | CI | Brak joba Androida; nikt nie sprawdza portu `10.0.2.2:8080`, kolizji 8080/8090 i nadpisania webowego `dist` przez build mobilny | [A-16](../backlog/issues/2026-11-06-android-audit/A-16-gh-actions-port-konflikty.md) |

### Co działa i nie jest znaleziskiem

- CORS i preflight PocketBase działają dla `http://localhost` i
  `Authorization`; sprawdzone na żywym stosie Docker.
- Hash router w aplikacji pielgrzyma i w panelu admina działa podczas
  nawigacji w SPA; `createWebHashHistory` nie gubi `index.html` przy
  `pushState`. Problem dotyczy tylko pełnego wczytania adresu
  `/admin/#/...` (issue A-14).
- `www/admin` i `www/documents` są obecne w aktualnym buildzie. Ryzyko
  polega na tym, że build **nie wymusza** ich obecności (issue A-12).
- Konta demo działają w obecnym APK, bo build został wykonany z
  `VITE_DEMO_ACCOUNTS=true`; domyślny `mobile:build` tego nie ustawia
  (issue A-06).

## Konsekwencje

### Pozytywne

- Mamy jawną, powtarzalną listę blokad przed wydaniem Androida, z dowodami
  `plik:linia` i kryteriami akceptacji.
- Rozdzielamy problemy runtime (PDF, linki, offline) od problemów wdrożeniowych
  (HTTPS, CSP, podpis), więc nie mieszają się w jednym „nie działa”.
- Wiemy, że wielourządzeniowość nie jest problemem samego logowania, tylko
  braku wykrywania konfliktów i odświeżania — to pozwala zaprojektować
  poprawkę zamiast zgadywać.

### Negatywne / koszty

- Część napraw wymaga nowych pluginów Cordovy (FileProvider/Share) albo
  natywnego kodu; to zwiększa APK i komplikuje build.
- Wprowadzenie atomowego wykrywania konfliktu wymaga zmiany kontraktu zapisu
  (nagłówek/pole `expectedUpdatedAt` + hook PocketBase zwracający 409), czyli
  pracy w API i w klientach.
- Dwa warianty builda (dev/release) wydłużają CI i wymagają utrzymania
  osobnych konfiguracji.
- Do czasu zamknięcia P0/P1 aplikacja Android nie powinna być rozdawana
  pielgrzymom jako „gotowa”.

### Neutralne

- Wersja Android nadal korzysta z tego samego kodu web; nie tworzymy drugiej
  aplikacji.
- Część znalezisk to ograniczenia platformy (PDF w WebView, Web Share, push
  bez FCM), a nie błędy implementacji; wymagają decyzji produktowej, nie
  „naprawy” CSS.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Zostawić APK jako preview bez listy issues | Brak właściciela ryzyka; problemy PDF/offline/sesji wracają przy każdym buildzie i nie są widoczne w testach webowych. |
| Ograniczyć się do wersji web i porzucić Cordovę | Użytkownicy potrzebują instalowalnej aplikacji w terenie; decyzja o Cordovie (ADR-0032) została podjęta świadomie. |
| Naprawiać wszystko w jednym „big bang” PR | Zmiany dotyczą niezależnych warstw (API, WebView, build, UI); jeden PR uniemożliwia weryfikację i rollback. |
| Rozwiązać wielourządzeniowość przez blokadę jednej sesji | Uderza w organizatorów pracujących na telefonie i laptopie; nie rozwiązuje konfliktu dwóch kart tej samej przeglądarki. |
| Zaufać last-write-wins i liczyć na szybkie odświeżanie | W danych osobowych i logistyce pielgrzymki ciche nadpisanie jest niedopuszczalne. |
| Dodać realtime/CRDT od razu | Znacznie większy zakres niż potrzebny; conflict detection + refresh rozwiązuje problem taniej. |

## Powiązane

- [ADR-0032](0032-cordova-android.md) — decyzja o Cordovie i ograniczenia platformy.
- [ADR-0034](0034-wielourzadzeniowa-edycja-admina.md) — współbieżna edycja i wiele urządzeń.
- [ADR-0005](0005-pwa-offline-first.md) — offline-first i cache.
- [ADR-0002](0002-backend-pocketbase.md) — PocketBase i model danych.
- Issues: [`docs/backlog/issues/2026-11-06-android-audit/`](../backlog/issues/2026-11-06-android-audit/README.md).
