# E4 — PWA i wydajność

- **Cel epiku:** zastąpić ręczny service worker prototypu generowanym przez `vite-plugin-pwa`/Workbox, dostarczyć poprawne offline (fonty, ikony, API, zapisy) i domknąć budżety wydajności jako bramkę CI.
- **Wartość dla użytkownika:** aplikacja otwiera się w lesie bez zasięgu, pokazuje plan i śpiewnik z pamięci urządzenia, nie gubi zapisu wykonanego offline i sama informuje, gdy dostępna jest nowa wersja.
- **Zależne epiki:** wymaga E2 (aplikacja pielgrzyma) i E7 (CI oraz Caddy); E6 korzysta z tego epiku w testach T-11 i T-16; E9 dokumentuje pomiary.
- **Definicja ukończenia epiku (DoD):**
  - [ ] W repozytorium nie ma ręcznego `apps/web/public/sw.js`; service worker generuje `vite-plugin-pwa` (dowód: zawartość `dist/` i brak pliku w `public/`).
  - [ ] Po pierwszej wizycie online aplikacja działa offline w trybie samolotowym: powłoka, Poppins, ikony Material Symbols, plan, śpiewnik i modlitwy (dowód: test E2E z T-11).
  - [ ] Żadne żądanie do kolekcji z danymi osobowymi ani do endpointów OTP nie jest zapisywane w cache (dowód: test konfiguracji i zrzut Cache Storage).
  - [ ] Nowa wersja aplikacji pokazuje pasek „Dostępna nowa wersja” i NIE przeładowuje aplikacji samoczynnie (ADR-0005 pkt 5).
  - [ ] Budżety: initial JS < 250 kB gzip, LCP < 2,5 s na 4G, CLS < 0,1, TTI < 3,5 s — bramka CI czerwienieje przy przekroczeniu.

## Podsumowanie zadań

| ID | Zadanie | Zależy od | Rozmiar | Pliki (główne) |
| --- | --- | --- | --- | --- |
| P-01 | Migracja na `vite-plugin-pwa` (Workbox) i usunięcie starego SW | F-01, F-02 | L | `apps/web/vite.config.ts`, `apps/web/public/sw.js` (usunięcie) |
| P-02 | Precache fontów i ikon: self-host Poppins i Material Symbols | F-01, P-01 | M | `apps/web/src/assets/fonts/**` |
| P-03 | Strategia API w Workbox: NetworkFirst 3 s i NetworkOnly dla danych osobowych | F-04, F-06, P-01 | L | `apps/web/src/pwa/runtimeCaching.ts` |
| P-04 | Kolejka zapisów offline z idempotencją | F-06, F-10, P-03 | L | `packages/api-client/src/queue/writeQueue.ts` |
| P-05 | Tryb aktualizacji `prompt` i pasek „Dostępna nowa wersja” | P-01 | M | `apps/web/src/pwa/registerServiceWorker.ts` |
| P-06 | Manifest PWA: `id`, `lang`, `description`, `screenshots`, ikony 180 i maskable | P-01 | M | `apps/web/vite.config.ts`, `apps/web/public/icons/**` |
| P-07 | Wskaźnik online/offline i informacja „dane z HH:MM” | F-06, P-03 | M | `apps/web/src/app/components/NetworkStatusBar.vue` |
| P-08 | Budżety wydajności i Lighthouse CI jako bramka | P-01, D-05 | M | `.github/workflows/ci.yml`, `tests/lighthouse/lighthouserc.json` |
| P-09 | Optymalizacja startu: lazy trasy, preload fontów, brak blokującego CSS | F-01, F-02, P-02 | M | `apps/web/index.html`, `apps/web/vite.config.ts` |
| P-10 | Pomiar i raport realnego czasu pierwszego renderu | P-08, P-09 | M | `apps/web/src/app/performance/firstRender.ts`, `tests/lighthouse/report.mjs` |

---

## P-01 — Migracja na `vite-plugin-pwa` (Workbox) i usunięcie starego SW

**Cel:** service worker aplikacji pielgrzyma jest generowany przez `vite-plugin-pwa` (Workbox) z manifestem precache zawierającym assety buildu; ręczny `public/sw.js` i ręczny manifest znikają z repozytorium.

**Kontekst:** `legacy/pielgrzym-vue/public/sw.js` ma ręcznie wpisaną wersję cache (`sw.js:3`) i precache złożony z trzech pozycji: `'./'`, `'./index.html'`, `'./manifest.webmanifest'` (`sw.js:4`) — bez assetów JS/CSS z buildu, bo ich hashe nie są znane w źródle (`docs/recon/01-frontend-audit.md`, PWA poz. 2). Katalog `legacy/pielgrzym-vue/dist/` nadal leży w drzewie mimo `.gitignore:7` i zawiera stary `sw.js` — serwowanie z ręki może wskrzesić nieaktualny service worker (PWA poz. 6). ADR-0005 pkt 1 wymaga precache wszystkich statycznych assetów z wersjonowaniem po hashu.

**Zależy od:** F-01, F-02

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| usuń | `apps/web/public/sw.js` | ręczny service worker nie istnieje w nowej aplikacji |
| usuń | `apps/web/public/manifest.webmanifest` | manifest generuje plugin (P-06) |
| zmień | `apps/web/vite.config.ts` | `VitePWA({ registerType: 'prompt', strategies: 'generateSW', workbox: { globPatterns, navigateFallback, cleanupOutdatedCaches } })` |
| utwórz | `apps/web/src/pwa/registerServiceWorker.ts` | rejestracja SW wyłącznie w buildzie produkcyjnym |
| zmień | `apps/web/src/main.ts` | wywołanie `registerServiceWorker()` pod warunkiem `import.meta.env.PROD` |

**Jak to zrobić (kroki):**
1. Dodaj `vite-plugin-pwa@^2` do `apps/web/package.json` (wymaga `vite ^7` i `node >= 20.19` — ADR-0004, „Neutralne”).
2. W `vite.config.ts` dodaj `VitePWA` z `strategies: 'generateSW'` (nie pisz własnego SW), `registerType: 'prompt'` (szczegóły w P-05), `injectRegister: false` (rejestracją zajmuje się nasz moduł z kroku 4) oraz `workbox.globPatterns: ['**/*.{js,css,html,woff2,png,svg,webmanifest}']` i `cleanupOutdatedCaches: true`.
3. Ustaw `navigateFallback: '/index.html'` i wyklucz z fallbacku prefiks API (`navigateFallbackDenylist: [/^\/api\//]`) — inaczej żądanie do API bez sieci zwróci `index.html` zamiast błędu.
4. `registerServiceWorker.ts`: rejestruj wyłącznie, gdy `import.meta.env.PROD` (wzorzec z `legacy/pielgrzym-vue/src/main.js:19-20`); w dev nie rejestruj niczego. Obsłuż `updatefound` i `controllerchange` w P-05.
5. Usuń `apps/web/public/sw.js` i `apps/web/public/manifest.webmanifest`. Usuń katalog `legacy/pielgrzym-vue/dist/` (artefakt buildu, PWA poz. 6). Nie usuwaj niczego innego z `legacy/`.
6. Ustaw `devOptions.enabled: false` — testy offline robimy na buildzie (`vite preview` albo `docker compose`), a nie na dev-serwerze.
7. Sprawdź, że w `dist/` powstają: `sw.js`, `workbox-*.js`, `manifest.webmanifest` i że lista precache zawiera pliki JS/CSS z hashami.

**Kontrakt / interfejsy:**
- `registerServiceWorker(): Promise<void>` — rejestruje SW, gdy `import.meta.env.PROD`; w innym wypadku nic nie robi i nie rzuca.
- Konfiguracja Workbox jest eksportowana z `apps/web/src/pwa/runtimeCaching.ts` (P-03) i wstrzykiwana do `workbox.runtimeCaching` — jedno źródło prawdy, testowalne bez buildu.
- Service worker działa wyłącznie na `scope` ustawionym przez plugin (`base` z F-01); nie rejestruj SW z relatywną ścieżką `'./sw.js'` tak jak prototyp (ryzyko opisane w audycie PWA, poz. 4).

**Testy (obowiązkowe):**
- `apps/web/src/pwa/__tests__/registerServiceWorker.spec.ts`: przy `import.meta.env.PROD = false` funkcja nie wywołuje `navigator.serviceWorker.register` (0 wywołań); przy `PROD = true` wywołuje dokładnie raz ze ścieżką absolutną względem `BASE_URL`.
- Test repozytorium `apps/web/src/pwa/__tests__/no-legacy-sw.spec.ts`: plik `apps/web/public/sw.js` nie istnieje; w `apps/web/src` nie ma napisu `'pielgrzym-v2'`.
- Test buildu (skrypt w `scripts/check-pwa-build.mjs` uruchamiany w CI): `dist/sw.js` i `dist/manifest.webmanifest` istnieją, a precache manifest zawiera co najmniej jeden plik `.js` i jeden `.css`.
- Test negatywny: przy `registerType` innym niż `prompt` test konfiguracji failuje (zakaz automatycznego `skipWaiting` z ADR-0005 pkt 5); przy braku pliku `dist/sw.js` skrypt `check-pwa-build.mjs` kończy się kodem 1, a nie ostrzeżeniem.
- Komenda: `npm run test -w @ordynariat/web -- pwa` oraz `npm run build -w @ordynariat/web && node scripts/check-pwa-build.mjs`.

**Kryteria akceptacji:**
- [ ] `apps/web/public/sw.js` nie istnieje, a `dist/sw.js` powstaje z buildu.
- [ ] Lista precache zawiera assety z hashami (wklejony fragment `dist/sw.js`).
- [ ] W trybie deweloperskim service worker nie jest rejestrowany.
- [ ] `legacy/pielgrzym-vue/dist/` nie istnieje w drzewie roboczym.

**Dowód wykonania (wymagany w PR):**
- `npm run build -w @ordynariat/web && node scripts/check-pwa-build.mjs` → wklejony wynik z liczbą plików w precache.
- Zrzut ekranu zakładki Application → Service Workers z aktywnym SW w wersji z buildu.
- Wklejony `git status --short` pokazujący usunięcie `public/sw.js` i `public/manifest.webmanifest`.

**ADR:** ADR-0005 (Workbox zamiast ręcznego SW, precache app shellu), ADR-0007 (`base` i zakres SW).
**Ryzyka / uwagi:** Dwa service workery na jednym `scope` to konflikt — jeśli stary SW z prototypu został kiedykolwiek zarejestrowany na tej samej domenie, użytkownicy potrzebują jednorazowego wyczyszczenia (`skipWaiting` + `clients.claim` w nowym SW działa, ale instrukcja dla deweloperów musi trafić do `CONTRIBUTING.md` — N-02). `generateSW` nie pozwala dopisać własnej logiki do SW — jeśli pojawi się taka potrzeba, przejście na `injectManifest` wymaga ADR-a.

---

## P-02 — Precache fontów i ikon: self-host Poppins i Material Symbols

**Cel:** Poppins i Material Symbols są serwowane z własnej domeny, wchodzą do precache Workboxa i działają offline — bez połączenia z `fonts.googleapis.com`.

**Kontekst:** `legacy/pielgrzym-vue/index.html:11-12` ładuje oba fonty z Google Fonts, a `sw.js:21` przerywa obsługę dla wszystkiego cross-origin, więc offline ikony renderują się jako ligatury („menu”, „event_note”), a font spada do `sans-serif` (`docs/recon/01-frontend-audit.md`, PWA poz. 1). To dokładnie psuje aplikację w scenariuszu, dla którego powstała — w terenie bez zasięgu. Dodatkowo każde żądanie do Google Fonts ujawnia adres IP użytkownika podmiotowi trzeciemu (RODO, ADR-0010 pkt 10: transfer poza EOG wymaga oceny).

**Zależy od:** F-01, P-01

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/web/src/assets/fonts/poppins-400.woff2`, `-500`, `-600`, `-700` | pliki fontu (podzbiór latin + latin-ext) |
| utwórz | `apps/web/src/assets/fonts/material-symbols-outlined.woff2` | ikony z podzbiorem używanych ligatur |
| utwórz | `apps/web/src/assets/fonts/fonts.css` | deklaracje `@font-face` z `font-display: swap` |
| utwórz | `apps/web/src/assets/fonts/LICENSE.txt` | licencja OFL (Poppins) i Apache-2.0 (Material Symbols) z atrybucją |
| zmień | `apps/web/index.html` | usunięcie `<link>` do `fonts.googleapis.com` i `preconnect`; `preload` dwóch najważniejszych plików |
| zmień | `apps/web/vite.config.ts` | `globPatterns` zawiera `woff2` (P-01) |

**Jak to zrobić (kroki):**
1. Pobierz pliki `woff2` Poppins (wagi 400, 500, 600, 700) w podzbiorach `latin` i `latin-ext` (polskie znaki) i umieść je w `apps/web/src/assets/fonts/`. Nie dodawaj zależności npm — pliki w repozytorium są prostsze i zgodne z AGENTS.md §7 (rozwiązanie bez nowej zależności).
2. Material Symbols: przygotuj podzbiór zawierający wyłącznie ligatury używane w aplikacji (lista z mockupów i prototypu: `menu`, `settings`, `event_note`, `menu_book`, `music_note`, `map`, `church`, `person`, `campaign`, `description`, `contact_support`, `logout`, `arrow_back`, `chevron_right`, `search`, `my_location`, `add`, `remove`, `alarm`, `school`, `restaurant`, `directions_walk`, `hotel`, `call`, `share`, `content_copy`, `check`, `close`, `warning`). Pełny zmienny font ma kilka megabajtów — podzbiór jest warunkiem budżetu z P-08.
3. `fonts.css`: `@font-face` z `font-display: swap`, `font-weight` i `unicode-range` dla podzbiorów; klasa `.material-symbols-outlined` z `font-variation-settings` tak jak w mockupach (`plan_pielgrzyma:117-119`), z jednym standardem wypełnienia (`FILL 0/1`) — dziś mockupy mają cztery różne klasy (`.filled`, `.fill`, `.icon-filled`, inline) i to trzeba ujednolicić.
4. `index.html`: usuń oba `<link>` do Google Fonts i `preconnect`; dodaj `<link rel="preload" as="font" type="font/woff2" crossorigin>` dla Poppins 400 i ikon.
5. `LICENSE.txt`: pełny tekst SIL Open Font License 1.1 dla Poppins i Apache License 2.0 dla Material Symbols wraz z informacją o źródle — wymóg licencyjny, nie ozdoba.
6. Sprawdź, że w `dist/assets` znajdują się pliki `woff2`, a w manifeście precache pojawiają się ich ścieżki.
7. Zweryfikuj rozmiar: łączny zestaw fontów nie może przekroczyć 400 kB (inaczej podziel podzbiory inaczej i udokumentuj w `docs/architecture/wydajnosc.md`).

**Kontrakt / interfejsy:**
- Nazwy plików: `poppins-<waga>.woff2`, `material-symbols-outlined.woff2`; ścieżka importu: `apps/web/src/assets/fonts/fonts.css` (importowany w `main.ts`).
- Klasa ikon: `.material-symbols-outlined` + modyfikator `.is-filled` dla ikon wypełnionych; zakaz tworzenia kolejnych wariantów klas.
- Zmienna motywu `$body-font-family: 'Poppins', sans-serif` pozostaje w `packages/ui` (F-05) — tutaj dostarczamy wyłącznie pliki i deklaracje `@font-face`.

**Testy (obowiązkowe):**
- `apps/web/src/assets/fonts/__tests__/no-google-fonts.spec.ts`: w `apps/web/index.html` i w `apps/web/src` nie występuje ciąg `fonts.googleapis.com` ani `fonts.gstatic.com`.
- `apps/web/src/assets/fonts/__tests__/font-files.spec.ts`: cztery pliki Poppins i plik ikon istnieją, każdy ma rozmiar > 1 kB i < 400 kB (zabezpieczenie przed pustym plikiem i przed pełnym fontem zmiennym).
- Test E2E (T-11): po wejściu offline ikona `menu` renderuje się jako glif (asercja na `font-family` i brak tekstu ligatury w `textContent`).
- Komenda: `npm run test -w @ordynariat/web -- fonts` oraz `npx playwright test tests/e2e/offline.spec.ts`.

**Kryteria akceptacji:**
- [ ] W aplikacji nie ma żadnego żądania do domen Google przy starcie (weryfikacja w zakładce Network).
- [ ] Offline po pierwszej wizycie: Poppins i ikony renderują się poprawnie (zrzut ekranu w trybie samolotowym).
- [ ] Pliki `woff2` są w manifeście precache.
- [ ] `LICENSE.txt` zawiera pełne teksty licencji i informację o źródle.

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/web -- fonts` → wklejony wynik.
- Zrzut ekranu zakładki Network z filtrem `fonts` pokazujący wyłącznie żądania do własnej domeny.
- Zrzut ekranu aplikacji offline z poprawnymi ikonami i czcionką oraz tabela rozmiarów plików `woff2`.

**ADR:** wymaga nowego ADR-00XX: lokalne hostowanie fontów i ikon (odejście od Google Fonts ze względu na offline, budżet wydajności i RODO — ADR-0010 pkt 10).
**Ryzyka / uwagi:** Podzbiór ikon trzeba aktualizować, gdy pojawi się nowa ikona — inaczej użytkownik zobaczy tekst ligatury. Dodaj do `CONTRIBUTING.md` (N-02) procedurę dodania ikony i test, który porównuje użyte ligatury z zawartością podzbioru. Jeśli subsektyzacja bez narzędzia okaże się niewykonalna, alternatywą jest pakiet `@fontsource` — wymaga nowego ADR-a (zależność).

---

## P-03 — Strategia API w Workbox: NetworkFirst 3 s i NetworkOnly dla danych osobowych

**Cel:** żądania do danych konfiguracyjnych pielgrzymki są obsługiwane strategią `NetworkFirst` z limitem 3 s i fallbackiem do cache, a żądania dotyczące zapisów, uwierzytelniania i danych osobowych — `NetworkOnly`, bez zapisu w cache.

**Kontekst:** audyt PWA poz. 2: `sw.js:33-38` stosuje cache-first bez rewalidacji do WSZYSTKIEGO same-origin, więc gdyby `VITE_API_URL` w produkcji wskazał ten sam origin, odpowiedzi API zostałyby zapisane na stałe (brak TTL, brak `Vary`, brak unieważnienia przy deployu). ADR-0005 pkt 2 wymaga wprost: `NetworkFirst` z timeoutem 3 s dla danych konfiguracyjnych, `CacheFirst` dla zasobów niezmiennych i `NetworkOnly` dla zapisu oraz uwierzytelniania — „nigdy nie cache'ujemy odpowiedzi z danymi osobowymi”.

**Zależy od:** F-04, F-06, P-01

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/web/src/pwa/runtimeCaching.ts` | tablica `runtimeCaching` z wzorcami i strategiami |
| zmień | `apps/web/vite.config.ts` | `workbox.runtimeCaching: runtimeCachingOptions` |
| utwórz | `apps/web/src/pwa/__tests__/runtimeCaching.spec.ts` | test wzorców i wykluczeń |
| utwórz | `docs/architecture/wydajnosc.md` | tabela „co cache'ujemy, na jak długo i dlaczego” |

**Jak to zrobić (kroki):**
1. Zdefiniuj `runtimeCachingOptions`: dla wzorca `/api/collections/(songs|prayers|days|events|map_points|news|documents|contact_persons)` użyj `NetworkFirst` z `networkTimeoutSeconds: 3`, `cacheName: 'ordynariat-api-v1'`, `expiration: { maxEntries: 200, maxAgeSeconds: 604800 }`, `cacheableResponse: { statuses: [200] }`.
2. Dla wzorca `/api/collections/(participants|users|consents|access_logs)` oraz dla wszystkich ścieżek uwierzytelniania (`/api/collections/users/auth-with-otp`, `request-otp`, `auth-refresh`) ustaw `NetworkOnly` z jawnym komentarzem, że to wymóg ADR-0005 pkt 2 i ADR-0010 pkt 6.
3. Dla zapisów (`POST`, `PATCH`, `DELETE`) ustaw `NetworkOnly` — Workbox nie cache'uje metod innych niż GET, ale jawne reguły dokumentują decyzję i blokują przypadkowe rozszerzenia.
4. Rozdziel odpowiedzialności warstw, żeby nie duplikować danych: Workbox cache'uje ODPOWIEDZI HTTP (szybki start bez sieci, też dla pierwszego renderu przed inicjalizacją IndexedDB), a warstwa `withCache` z F-06 przechowuje DANE DOMENOWE (wersjonowanie schematu, TTL, walidacja zod). W `docs/architecture/wydajnosc.md` opisz oba poziomy i kolejność: store → IndexedDB → odpowiedź z Workbox → sieć.
5. Unieważnianie: przy zmianie konfiguracji ustaw nową nazwę cache (`ordynariat-api-v2`) — `cleanupOutdatedCaches` usunie starą. Nie polegaj na TTL jako jedynym mechanizmie.
6. Nie cache'uj odpowiedzi błędów ani przekierowań (`cacheableResponse.statuses: [200]`).
7. Sprawdź, że `navigateFallbackDenylist` (P-01) obejmuje prefiks API — inaczej żądanie do API offline dostanie `index.html`.

**Kontrakt / interfejsy:**
- `export const runtimeCachingOptions: RuntimeCaching[]` — jedna tablica, importowana przez `vite.config.ts` i przez testy.
- `const CACHE_NAMES = { api: 'ordynariat-api-v1' } as const` — nazwy cache w jednym miejscu.
- Zasada wiążąca: każda nowa kolekcja dodana do aplikacji MUSI zostać jawnie przypisana do jednej z dwóch grup (cache'owalna konfiguracja albo `NetworkOnly`) — brak wpisu oznacza brak cache, nie „domyślne cache-first”.

**Testy (obowiązkowe):**
- `apps/web/src/pwa/__tests__/runtimeCaching.spec.ts`: (a) URL `/api/collections/songs/records` pasuje do reguły `NetworkFirst`; (b) URL `/api/collections/participants/records` pasuje wyłącznie do `NetworkOnly`; (c) URL `/api/collections/users/request-otp` pasuje do `NetworkOnly`; (d) żadna reguła nie zawiera strategii `CacheFirst` dla ścieżki `/api/`.
- Test negatywny: konfiguracja nie zawiera wzorca `.*` (catch-all) dla `/api/` — inaczej przypadkowa kolekcja zostałaby zapisana w cache.
- Test E2E (T-11): offline żądanie do `/api/collections/songs/records` zwraca odpowiedź z cache (200), a żądanie do `/api/collections/participants/records` kończy się błędem sieci (brak odpowiedzi z cache).
- Komenda: `npm run test -w @ordynariat/web -- runtimeCaching`.

**Kryteria akceptacji:**
- [ ] Żadna odpowiedź z kolekcji `participants`, `users`, `consents` ani `access_logs` nie występuje w Cache Storage (dowód: zrzut).
- [ ] Offline żądanie danych konfiguracyjnych zwraca dane z cache w czasie < 100 ms.
- [ ] Timeout 3 s jest widoczny w konfiguracji i zgodny z AGENTS.md §8.4.
- [ ] Nowa kolekcja bez wpisu w `runtimeCachingOptions` nie jest cache'owana (test).

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/web -- runtimeCaching` → wklejony wynik.
- Zrzut ekranu Cache Storage po sesji z listą uczestników: brak wpisów z `participants`.
- Wklejona tabela z `docs/architecture/wydajnosc.md` (co, jak, na jak długo).

**ADR:** ADR-0005 pkt 2 (NetworkFirst 3 s, NetworkOnly dla danych osobowych), ADR-0010 pkt 6 (zakaz cache'owania danych osobowych).
**Ryzyka / uwagi:** Podwójne cache'owanie (Workbox + IndexedDB) może maskować błędy TTL — trzymaj się zasady: Workbox to warstwa transportowa, IndexedDB to warstwa domenowa. Przy zmianie kontraktu API podnieś nazwę cache, inaczej użytkownicy zobaczą stare kształty danych.

---

## P-04 — Kolejka zapisów offline z idempotencją

**Cel:** zapis wykonany bez sieci (zapis na pielgrzymkę, aktualizacja danych uczestnika) trafia do kolejki w IndexedDB, jest ponawiany po odzyskaniu połączenia i nigdy nie tworzy duplikatu dzięki kluczowi idempotencji.

**Kontekst:** dziś zapisy offline nie istnieją — F-10 zapisuje szkic lokalnie i pokazuje komunikat, ale nie ponawia wysyłki. ADR-0005 pkt 4 wymaga kolejki w IndexedDB ze znacznikiem czasu i identyfikatorem idempotencji, opróżnianej po odzyskaniu sieci, z rozstrzyganiem konfliktów po stronie serwera i jawnym komunikatem w UI, jeśli zapis został odrzucony. Bez klucza idempotencji ponowienie po timeoutcie (F-04 nie ponawia `POST`) mogłoby utworzyć dwa zgłoszenia.

**Zależy od:** F-06, F-10, P-03

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `packages/api-client/src/queue/writeQueue.ts` | `enqueue`, `flush`, `pendingCount`, `subscribe` |
| utwórz | `packages/api-client/src/queue/types.ts` | `QueuedWrite`, `FlushReport` |
| utwórz | `packages/api-client/src/queue/__tests__/writeQueue.spec.ts` | testy kolejki, ponowień i limitów |
| zmień | `apps/web/src/features/registration/composables/useRegistrationSubmit.ts` | zapis offline trafia do kolejki zamiast szkicu |
| utwórz | `apps/web/src/app/components/OfflineQueueBanner.vue` | informacja „1 zapis czeka na wysłanie” |

**Jak to zrobić (kroki):**
1. `QueuedWrite`: `{ id: string; kind: 'registration.submit' | 'participant.update'; payload: unknown; idempotencyKey: string; createdAt: string; attempts: number; lastError: string | null }`. `id` i `idempotencyKey` generowane raz przy dodaniu do kolejki (`crypto.randomUUID()`) i niezmieniane przy ponowieniach.
2. `enqueue(op)` zapisuje operację w magazynie `queue` bazy `ordynariat-cache` (F-06) i natychmiast aktualizuje licznik w UI.
3. `flush()`: pobiera operacje posortowane po `createdAt`, dla każdej wywołuje odpowiednie repozytorium z nagłówkiem `X-Idempotency-Key: <idempotencyKey>`; sukces → usuwa wpis; błąd `retryable` → zwiększa `attempts` i zostawia; błąd nieretryowalny (`validation`, `forbidden`) → oznacza jako `failed` i pokazuje użytkownikowi konkretny powód.
4. Limity: maksymalnie 5 prób, backoff wykładniczy 2 s, 8 s, 30 s, 2 min, 10 min; po przekroczeniu limit operacja zostaje w kolejce ze stanem `failed` i wymaga decyzji użytkownika („Wyślij ponownie” / „Odrzuć”).
5. Wyzwalacze `flush()`: zdarzenie `online`, powrót do aplikacji (`visibilitychange`), start aplikacji po zalogowaniu. `flush()` jest idempotentny — równoległe wywołanie nie przetwarza tej samej operacji dwa razy (blokada w pamięci + wersjonowanie wpisu).
6. Idempotencja po stronie serwera: hook PocketBase sprawdza `X-Idempotency-Key` i zwraca istniejący rekord zamiast tworzyć nowy (wymaga E1). Panel i aplikacja nie mogą polegać wyłącznie na kliencie.
7. Konflikt: jeśli serwer odrzuci aktualizację (rekord zmieniony), pokaż komunikat `queue.conflict` z informacją, że zmiany z serwera mają pierwszeństwo, i nie nadpisuj po cichu.
8. Kolejka jest czyszczona po wylogowaniu (dane osobowe nie mogą zostać na urządzeniu po wylogowaniu) — z ostrzeżeniem, jeśli coś czeka na wysłanie.
9. `OfflineQueueBanner` pokazuje liczbę oczekujących operacji i stan ostatniej próby; nie blokuje interfejsu.

**Kontrakt / interfejsy:**
- `enqueue(op: Omit<QueuedWrite, 'id' | 'createdAt' | 'attempts' | 'lastError'>): Promise<string>`
- `flush(): Promise<FlushReport>`; `interface FlushReport { sent: number; remaining: number; failed: ReadonlyArray<{ id: string; reason: string }> }`
- `pendingCount(): Promise<number>`, `subscribe(cb: (count: number) => void): () => void`, `clear(): Promise<void>`.
- Nagłówek `X-Idempotency-Key` obowiązkowy dla wszystkich operacji zapisu przechodzących przez kolejkę; serwer zwraca `200` z istniejącym rekordem przy powtórzeniu.
- `data-testid`: `offline-queue-banner`, `offline-queue-retry`, `offline-queue-discard`.

**Testy (obowiązkowe):**
- `packages/api-client/src/queue/__tests__/writeQueue.spec.ts` (MSW + fałszywy zegar): (a) operacja dodana offline jest wysyłana po zdarzeniu `online` dokładnie raz; (b) pięć nieudanych prób oznacza operację jako `failed` i nie usuwa jej z kolejki; (c) dwa równoległe `flush()` nie wysyłają tej samej operacji dwa razy; (d) `clear()` usuwa wszystkie wpisy.
- Test integracyjny (T-06, wymaga E1): dwa żądania `POST` z tym samym `X-Idempotency-Key` tworzą dokładnie jeden rekord uczestnika.
- Test negatywny: operacja z `validation` (np. brak wymaganego pola) nie jest ponawiana i pokazuje powód; `attempts` nie rośnie.
- Komenda: `npm run test -w @ordynariat/api-client -- writeQueue`.

**Kryteria akceptacji:**
- [ ] Zapis wykonany w trybie samolotowym trafia do kolejki, a po włączeniu sieci jest wysyłany bez udziału użytkownika.
- [ ] Powtórzenie żądania z tym samym kluczem idempotencji nie tworzy duplikatu.
- [ ] Operacja trwale nieudana jest widoczna w UI z możliwością ponowienia albo odrzucenia.
- [ ] Wylogowanie czyści kolejkę i nie zostawia danych osobowych na urządzeniu.

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/api-client -- writeQueue` → wklejony wynik.
- Zrzut ekranu IndexedDB z magazynem `queue` przed i po wysłaniu.
- Zrzut ekranu paska „1 zapis czeka na wysłanie” oraz komunikatu po udanej synchronizacji.

**ADR:** ADR-0005 pkt 4 (kolejka w IndexedDB, idempotencja, konflikt rozstrzyga serwer), ADR-0010 pkt 9 (brak danych osobowych w logach i po wylogowaniu).
**Ryzyka / uwagi:** Kolejka nie może rosnąć w nieskończoność — limit 50 operacji i 7 dni, po czym wymagana decyzja użytkownika. Zapis w kolejce zawiera dane osobowe, więc musi być usuwany po wysłaniu i po wylogowaniu; nie loguj `payload` do konsoli.

---

## P-05 — Tryb aktualizacji `prompt` i pasek „Dostępna nowa wersja”

**Cel:** nowa wersja aplikacji czeka na decyzję użytkownika: pojawia się pasek „Dostępna nowa wersja” z przyciskami „Odśwież” i „Później”, a aplikacja nigdy nie przeładowuje się samoczynnie w trakcie pracy.

**Kontekst:** prototyp rejestruje service worker z `skipWaiting()` w `install` (`legacy/pielgrzym-vue/public/sw.js:7`) i nie obsługuje `updatefound`/`controllerchange` (`main.js:19-20`), więc nowa wersja przejmuje kontrolę bez wiedzy użytkownika, a stara pozostaje w cache do czasu zmiany ręcznej wersji (`sw.js:3`) — audyt PWA poz. 4 i 2. ADR-0005 pkt 5 wymaga `registerType: 'prompt'` i zakazuje automatycznego `skipWaiting`, bo przerwanie wypełniania formularza jest gorsze niż chwilowe opóźnienie aktualizacji.

**Zależy od:** P-01

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| zmień | `apps/web/vite.config.ts` | `registerType: 'prompt'`, brak `skipWaiting` i `clientsClaim` |
| zmień | `apps/web/src/pwa/registerServiceWorker.ts` | `useRegisterSW` z `virtual:pwa-register/vue` |
| utwórz | `apps/web/src/app/components/UpdatePromptBar.vue` | pasek z akcjami „Odśwież” i „Później” |
| utwórz | `apps/web/src/app/composables/useUpdatePrompt.ts` | stan `needRefresh`, `offlineReady`, odroczenie 24 h |
| zmień | `apps/web/src/locales/pl.json` | klucze `pwa.newVersion`, `pwa.refresh`, `pwa.later`, `pwa.offlineReady` |

**Jak to zrobić (kroki):**
1. W konfiguracji pluginu nie ustawiaj `workbox.skipWaiting` ani `clientsClaim` — nowy SW ma czekać.
2. `useUpdatePrompt()` opakowuje `useRegisterSW({ immediate: true })` i wystawia `needRefresh`, `offlineReady`, `update()` (`updateServiceWorker(true)`), `dismiss()`.
3. `dismiss()` zapisuje znacznik `ordynariat:pwa:snooze` z datą +24 h; pasek nie pokazuje się do tego czasu, ale przy następnym starcie po terminie pojawia się ponownie. Nie ukrywaj paska na stałe.
4. `UpdatePromptBar`: pasek na dole ekranu (nie modal), z tekstem `pwa.newVersion`, przyciskiem `pwa.refresh` i akcją tekstową `pwa.later`; `role="status"` i `aria-live="polite"`, żeby czytnik ekranu ogłosił zmianę.
5. Ostrzeżenie przed odświeżeniem: jeśli formularz zapisu ma niezapisane zmiany (`dirty`), kliknięcie „Odśwież” pokazuje potwierdzenie; po potwierdzeniu stan formularza jest zapisywany jako szkic (F-10), a dopiero potem następuje przeładowanie.
6. `offlineReady` → jednorazowy `v-snackbar` „Aplikacja gotowa do pracy offline” (klucz `pwa.offlineReady`), zapamiętany, żeby nie wracał po każdym starcie.
7. W `/ustawienia` (F-20) pokaż aktualną wersję aplikacji i przycisk „Sprawdź aktualizacje” wołający `registration.update()`.

**Kontrakt / interfejsy:**
- `useUpdatePrompt()` → `{ needRefresh: Ref<boolean>; offlineReady: Ref<boolean>; update(): Promise<void>; dismiss(): void; checkForUpdate(): Promise<void> }`
- Klucz `ordynariat:pwa:snooze`: `{ until: string }` (ISO 8601 UTC).
- Zasada: żadne miejsce w kodzie nie wywołuje `skipWaiting()` ani nie przeładowuje strony bez akcji użytkownika.

**Testy (obowiązkowe):**
- `apps/web/src/app/__tests__/useUpdatePrompt.spec.ts` (mock `virtual:pwa-register/vue`): (a) `needRefresh = true` pokazuje pasek; (b) `dismiss()` ukrywa pasek i zapisuje znacznik +24 h; (c) po upływie 24 h (fałszywy zegar) pasek pojawia się ponownie; (d) `update()` wywołuje `updateServiceWorker(true)` dokładnie raz.
- Test negatywny: pasek nie pojawia się, gdy `needRefresh = false`; `checkForUpdate()` nie przeładowuje strony.
- Test formularza: `update()` przy `dirty = true` najpierw pokazuje potwierdzenie, a po anulowaniu nie przeładowuje strony.
- Komenda: `npm run test -w @ordynariat/web -- useUpdatePrompt`.

**Kryteria akceptacji:**
- [ ] Aplikacja nigdy nie przeładowuje się samoczynnie po wdrożeniu nowej wersji (test i przegląd konfiguracji).
- [ ] Pasek jest dostępny z klawiaturą i ogłaszany przez czytnik ekranu.
- [ ] „Później” odkłada pasek o 24 h, ale nie ukrywa go na stałe.
- [ ] Aktualizacja nie gubi niezapisanych danych formularza.

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/web -- useUpdatePrompt` → wklejony wynik.
- Nagranie lub dwa zrzuty ekranu: pasek nowej wersji oraz zachowanie po „Później”.
- Wklejony fragment `vite.config.ts` bez `skipWaiting`.

**ADR:** ADR-0005 pkt 5 (`registerType: 'prompt'`, zakaz automatycznego `skipWaiting`).
**Ryzyka / uwagi:** Użytkownicy, którzy nigdy nie klikną „Odśwież”, pozostaną na starej wersji — to koszt zaakceptowany w ADR-0005; nie obchodź go, wymuszając aktualizację. Po wdrożeniu zmiany łamiącej kontrakt API stara wersja musi nadal działać (migracje kompatybilne wstecz — D-14).

---

## P-06 — Manifest PWA: `id`, `lang`, `description`, `screenshots`, ikony 180 i maskable

**Cel:** manifest generowany przez plugin zawiera komplet pól wymaganych przez instalację i sklepy z aplikacjami, a zestaw ikon obejmuje rozmiar 180×180 dla iOS oraz ikonę maskowalną.

**Kontekst:** manifest prototypu ma 13 linii i pola: `name`, `short_name`, `start_url`, `scope`, `display`, `background_color`, `theme_color` oraz dwie ikony (192 bez `purpose` i 512 z `purpose: "any maskable"`). Brakuje: `id`, `lang`, `dir`, `description`, `orientation`, `categories`, `display_override`, `screenshots`, `shortcuts` i ikony 180×180 — `index.html:9` podaje plik 192×192 jako `apple-touch-icon` (`docs/recon/01-frontend-audit.md`, PWA poz. 5 i 7). Bez `screenshots` instalacja na Androidzie pokazuje ubogi prompt, a bez ikony 180 iOS wyświetla nieostry skrót na ekranie głównym.

**Zależy od:** P-01

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| zmień | `apps/web/vite.config.ts` | sekcja `manifest` pluginu: `id`, `lang`, `dir`, `description`, `categories`, `display_override`, `orientation`, `shortcuts`, `screenshots`, `icons` |
| utwórz | `apps/web/public/icons/icon-180.png` | ikona dla iOS (`apple-touch-icon`) |
| utwórz | `apps/web/public/icons/icon-maskable-512.png` | ikona maskowalna z bezpiecznym marginesem 20% |
| utwórz | `apps/web/public/screenshots/pielgrzym-plan-1080x1920.png` i `…-spiewnik-…` | zrzuty do promptu instalacji (format `narrow`) |
| zmień | `apps/web/index.html` | `apple-touch-icon` na plik 180×180; `theme-color` z `media` dla trybu ciemnego |
| zmień | `apps/web/scripts/gen-icons.mjs` (przeniesiony z `legacy/…/scripts/gen-icons.mjs`) | generowanie 180, 192, 512 i maskowalnej 512 z jednego źródła |

**Jak to zrobić (kroki):**
1. Przenieś i rozszerz generator ikon: jedno źródło (SVG lub PNG 1024×1024 z motywem krzyża na tle `#35444C`) → pliki 180, 192, 512 oraz maskowalna 512 (postać z marginesem 20%, żeby systemowe przycięcie nie obcięło symbolu).
2. W manifeście ustaw: `id: '/pielgrzym/'` (stabilny identyfikator instalacji — zmiana `id` tworzy drugą ikonę u użytkownika), `lang: 'pl'`, `dir: 'ltr'`, `description` z `t()` (krótki opis po polsku), `categories: ['travel', 'lifestyle']`, `orientation: 'portrait'`, `display_override: ['standalone']`, `start_url: '/plan'` (nie `'./'` jak w prototypie), `scope: '/'`.
3. `shortcuts`: „Plan” (`/plan`), „Śpiewnik” (`/spiewnik`), „Moje konto” (`/moje-konto`) — skróty z ekranu głównego, każdy z ikoną 96×96.
4. `screenshots`: co najmniej dwa zrzuty w formacie `narrow` (1080×1920) — plan dnia i śpiewnik, wykonane na urządzeniu lub w emulacji przy szerokości 360 px; pliki nie mogą zawierać danych osobowych (użyj danych demonstracyjnych z domeny `example.com`).
5. `theme_color` i `background_color`: wartości jasne i ciemne; w `index.html` dwa znaczniki `<meta name="theme-color">` z `media="(prefers-color-scheme: …)"` (naprawa audytu poz. 13 — dziś `theme-color` jest stały i daje biały błysk).
6. `apple-touch-icon` wskazuje plik 180×180 (naprawa PWA poz. 7).
7. Sprawdź manifest w Chrome DevTools → Application → Manifest: brak ostrzeżeń, wszystkie ikony ładują się z własnej domeny.

**Kontrakt / interfejsy:**
- `id: '/pielgrzym/'`, `start_url: '/plan'`, `scope: '/'` — wartości MUSZĄ zgadzać się z `base` z F-01; przy zmianie `base` aktualizuj oba miejsca razem.
- Ikony: `icon-180.png`, `icon-192.png`, `icon-512.png`, `icon-maskable-512.png`; ikony `shortcuts` 96×96.
- `screenshots` w formacie `narrow`; brak wariantu `wide` jest świadomy (aplikacja jest mobile-first).

**Testy (obowiązkowe):**
- `apps/web/src/pwa/__tests__/manifest.spec.ts`: import konfiguracji manifestu i asercje — pola `id`, `lang`, `dir`, `description`, `start_url`, `screenshots.length >= 2`, ikony zawierają rozmiar `180x180` oraz pozycję z `purpose` zawierającym `maskable`.
- Test plików: każdy plik ikony istnieje i ma poprawne wymiary (odczyt nagłówka PNG w `scripts/check-icons.mjs`).
- Test negatywny: ikona maskowalna różni się od zwykłej 512 (asercja na sumę kontrolną) — maskowalna nie może być kopią pełnego płótna bez marginesu.
- Komenda: `npm run test -w @ordynariat/web -- manifest` oraz `node scripts/check-icons.mjs`.

**Kryteria akceptacji:**
- [ ] DevTools nie zgłasza braków w manifeście; instalacja PWA proponuje dwa zrzuty ekranu.
- [ ] Na iOS skrót na ekranie głównym używa ikony 180×180 i nie jest rozmyty.
- [ ] `theme_color` zmienia się razem z motywem systemowym.
- [ ] `start_url` prowadzi do `/plan`, a nie do katalogu głównego z przekierowaniem.

**Dowód wykonania (wymagany w PR):**
- `node scripts/check-icons.mjs` → wklejony wynik z wymiarami wszystkich ikon.
- Zrzut ekranu DevTools → Application → Manifest z widocznymi polami i ikonami bez ostrzeżeń.
- Zrzut ekranu promptu instalacji z dwoma zrzutami ekranu (emulacja Androida).

**ADR:** ADR-0005 pkt 1 i 7 (app shell, instalowalność), ADR-0007 (`base` i `scope`), ADR-0010 pkt 1 (zrzuty bez danych osobowych).
**Ryzyka / uwagi:** Zmiana `id` po pierwszym wydaniu tworzy drugą ikonę u użytkowników — ustal wartość teraz i nie zmieniaj. Zrzuty ekranu trafiają do repozytorium, więc muszą być wykonane na danych fikcyjnych.

---

## P-07 — Wskaźnik online/offline i informacja „dane z HH:MM”

**Cel:** użytkownik zawsze wie, czy ma połączenie i jak świeże są dane, które widzi: pasek stanu pokazuje `offline` oraz godzinę ostatniej udanej synchronizacji, a nie tylko brak danych.

**Kontekst:** audyt poz. 8: brak stanu błędu, brak wskaźnika „ostatnia aktualizacja” i brak banera offline — `library.js:50` połyka błędy przez `Promise.allSettled`, więc użytkownik nie odróżnia „brak danych” od „brak sieci”. Audyt poz. 21: warunki `v-if="!plan"` nigdy nie zachodzą, więc „Ładowanie…” to kod nieosiągalny. ADR-0005 pkt 6 wymaga wskaźnika stanu sieci i informacji „dane mogą być nieaktualne od HH:MM”, a pkt 8 — znaczników czasu w UTC prezentowanych w czasie lokalnym.

**Zależy od:** F-06, P-03

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/web/src/app/composables/useNetworkStatus.ts` | `isOnline`, `wasOffline`, nasłuch `online`/`offline` |
| utwórz | `apps/web/src/app/components/NetworkStatusBar.vue` | pasek stanu: offline + „dane z HH:MM” |
| zmień | `apps/web/src/shared/staleness.ts` | `formatStaleness(savedAt, now, locale)` zwraca czytelny tekst |
| zmień | `apps/web/src/features/*/stores/*.ts` | wystawienie `lastUpdatedAt` i `state` (z F-06) do widoków |

**Jak to zrobić (kroki):**
1. `useNetworkStatus()`: `isOnline` inicjowane z `navigator.onLine`, aktualizowane zdarzeniami `online`/`offline` oraz — dodatkowo — wynikiem nieudanego żądania sieciowego (`navigator.onLine` kłamie przy „captive portal”).
2. `NetworkStatusBar`: gdy offline — pasek z ikoną i tekstem `offline.banner` („Brak połączenia — pokazujemy dane zapisane na urządzeniu”); gdy dane z cache są starsze niż 15 minut — dopisek `offline.staleSince {time}`.
3. `formatStaleness`: „przed chwilą” (< 1 min), „X min temu” (< 60 min), „dane z HH:MM” (dzisiaj), „dane z DD.MM, HH:MM” (inny dzień). Wszystko przez `Intl.RelativeTimeFormat`/`DateTimeFormat` z lokalizacją z i18n.
4. Pasek jest wspólny dla wszystkich widoków: renderowany w `AppShell` (F-05), a nie w każdym widoku osobno.
5. Po udanej synchronizacji pasek pokazuje krótko „Zaktualizowano” i znika (nie zajmuje miejsca na stałe, gdy wszystko działa).
6. Nie używaj `window.alert` ani blokujących dialogów — informacja ma być nienachalna.
7. Stan sieci nie może blokować interfejsu: brak połączenia to informacja, nie błąd.

**Kontrakt / interfejsy:**
- `useNetworkStatus()` → `{ isOnline: Ref<boolean>; lastCheckAt: Ref<string>; reportNetworkFailure(): void; reportNetworkSuccess(): void }`
- `formatStaleness(savedAt: string | null, now: Date, locale: string): string` — zwraca pusty string dla `null`.
- `data-testid`: `network-status-bar`, `network-offline-text`, `network-stale-text`.

**Testy (obowiązkowe):**
- `apps/web/src/app/__tests__/networkStatus.spec.ts`: (a) zdarzenie `offline` ustawia `isOnline = false` i pokazuje pasek; (b) zdarzenie `online` ukrywa pasek i wywołuje `flush()` kolejki (P-04); (c) nieudane żądanie sieciowe ustawia stan offline mimo `navigator.onLine = true`.
- `apps/web/src/shared/__tests__/staleness.spec.ts` (fałszywy zegar): `savedAt` 30 s temu → „przed chwilą”; 10 min → „10 min temu”; wczoraj → „dane z DD.MM, HH:MM”.
- Test negatywny: `savedAt = null` → pasek nie pokazuje czasu, brak wyjątku.
- Komenda: `npm run test -w @ordynariat/web -- networkStatus staleness`.

**Kryteria akceptacji:**
- [ ] Pasek offline pojawia się w każdej aplikacji widoku bez przeładowania strony.
- [ ] Użytkownik widzi godzinę ostatniej aktualizacji danych z cache.
- [ ] Powrót połączenia automatycznie uruchamia synchronizację kolejki i odświeżenie danych.
- [ ] Pasek nie przesuwa treści w sposób powodujący CLS > 0,1 (rezerwacja wysokości).

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/web -- networkStatus staleness` → wklejony wynik.
- Zrzuty ekranu: pasek offline, dopisek „dane z HH:MM”, krótkie potwierdzenie „Zaktualizowano”.
- Pomiar CLS z Lighthouse dla widoku z widocznym paskiem (wynik < 0,1).

**ADR:** ADR-0005 pkt 6 i 8 (wskaźnik sieci, znaczniki czasu UTC prezentowane lokalnie).
**Ryzyka / uwagi:** `navigator.onLine` nie wykrywa braku internetu za captive portal — dlatego stan jest korygowany realnym wynikiem żądań. Pasek nie może być jedynym miejscem informacji o błędzie: widoki nadal mają własne stany błędu.

---

## P-08 — Budżety wydajności i Lighthouse CI jako bramka

**Cel:** budżety wydajności są zapisane w repozytorium i egzekwowane w CI — przekroczenie któregokolwiek progu czerwieni PR, a nie tylko pojawia się w raporcie.

**Kontekst:** ADR-0005 pkt 7 wyznacza budżety: LCP < 2,5 s na 4G (mobile), TTI < 3,5 s, initial JS < 250 kB gzip, CLS < 0,1. AGENTS.md §8.4 powtarza budżet i mówi wprost: „Przekroczenie = zadanie wraca do poprawy”. ADR-0006 pkt 7 wymaga, żeby Lighthouse CI był częścią bramki CI dla `apps/web`. Dziś nie ma żadnego pomiaru — prototyp ma jeden plik JS bez podziału na chunki (audyt poz. 17).

**Zależy od:** P-01, D-05

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `tests/lighthouse/lighthouserc.json` | konfiguracja Lighthouse CI z asercjami budżetów |
| utwórz | `tests/lighthouse/budgets.json` | budżety rozmiaru zasobów (JS/CSS/obrazy/fonty) |
| zmień | `.github/workflows/ci.yml` | job `lighthouse` (zależny od `build`) z artefaktem raportu |
| utwórz | `scripts/check-bundle-size.mjs` | kontrola rozmiaru initial JS (gzip) na podstawie `dist/.vite/manifest.json` |

**Jak to zrobić (kroki):**
1. `lighthouserc.json`: `ci.collect.staticDistDir: 'apps/web/dist'`, `ci.collect.settings.preset: 'desktop'` + drugi przebieg `mobile` z throttlingiem 4G; `ci.assert.assertions`: `categories:performance >= 0.9`, `largest-contentful-paint <= 2500`, `cumulative-layout-shift <= 0.1`, `interactive <= 3500`, `total-blocking-time <= 300`, `resource-summary:script:size <= 256000` (bajty), `resource-summary:total:size <= 1500000`.
2. `budgets.json` dla `resourceSummary`: skrypt 256 kB, CSS 60 kB, fonty 400 kB, obrazy 300 kB, suma 1,5 MB.
3. `check-bundle-size.mjs`: czyta `dist/.vite/manifest.json`, sumuje rozmiar gzip wejść ładowanych na starcie (`index.html` + importy statyczne) i failuje przy przekroczeniu 250 kB; wypisuje tabelę „entry → rozmiar gzip”.
4. Job CI `lighthouse` uruchamia się po `build`, publikuje raport jako artefakt i failuje przy naruszeniu asercji. Pełny przebieg tylko na PR do `master` i na `master`; na PR roboczych — jedna trasa (`/plan`).
5. Zapisz progi w `tests/lighthouse/budgets.json`, nie w workflow — zmiana budżetu ma być widoczna w przeglądzie kodu jako zmiana pliku z budżetami.
6. Dodaj do opisu PR szablon wiersza z wynikiem: „LCP … ms, CLS …, JS … kB gzip” (uzupełnij szablon PR z D-07).

**Kontrakt / interfejsy:**
- Budżety obowiązujące: initial JS ≤ 250 kB gzip, CSS ≤ 60 kB gzip, fonty ≤ 400 kB, LCP ≤ 2500 ms (4G mobile), TTI/interactive ≤ 3500 ms, CLS ≤ 0,1, TBT ≤ 300 ms, Lighthouse performance ≥ 0,9.
- Nazwa joba CI: `lighthouse`; artefakt: `lighthouse-report` (HTML + JSON).
- `check-bundle-size.mjs` exit code 1 przy przekroczeniu i wypisanie tabeli do logu.

**Testy (obowiązkowe):**
- `tests/lighthouse/__tests__/budgets.spec.ts`: plik budżetów jest poprawnym JSON-em, zawiera wszystkie siedem progów, a progi są zgodne z ADR-0005 pkt 7 (test chroni przed „cichym” podniesieniem budżetu).
- `scripts/__tests__/check-bundle-size.spec.ts`: dla manifestu z sumą 260 kB skrypt kończy się kodem 1; dla 200 kB — kodem 0.
- Test negatywny: celowe zwiększenie budżetu w pliku bez zmiany w ADR-0005 powoduje fail testu (budżety są częścią decyzji architektonicznej).
- Komenda: `npx lhci autorun --config tests/lighthouse/lighthouserc.json`, `node scripts/check-bundle-size.mjs`.

**Kryteria akceptacji:**
- [ ] Job `lighthouse` występuje w `ci.yml`, publikuje raport i blokuje merge przy naruszeniu.
- [ ] `node scripts/check-bundle-size.mjs` wypisuje rozmiar initial JS w kB gzip i failuje powyżej 250 kB.
- [ ] Raport Lighthouse dla `/plan` jest dostępny jako artefakt CI.
- [ ] Zmiana progu wymaga zmiany pliku budżetów i jest widoczna w diffie.

**Dowód wykonania (wymagany w PR):**
- `node scripts/check-bundle-size.mjs` → wklejona tabela z rozmiarami i wynikiem.
- Wklejony fragment logu CI z joba `lighthouse` (asercje PASS).
- Zrzut ekranu podsumowania raportu Lighthouse (LCP, CLS, TBT, rozmiar JS).

**ADR:** ADR-0005 pkt 7 (budżety), ADR-0006 pkt 7 (Lighthouse jako bramka CI), ADR-0009 pkt 1 (job w CI), AGENTS.md §8.4.
**Ryzyka / uwagi:** Lighthouse mierzy środowisko CI, które bywa wolniejsze od realnego urządzenia — progi są ustalone dla mobile 4G z throttlingiem, więc nie „poprawiaj” wyniku wyłączaniem throttlingu. Nie podnoś budżetu bez nowego ADR-a.

---

## P-09 — Optymalizacja startu: lazy trasy, preload fontów, brak blokującego CSS

**Cel:** pierwszy render następuje możliwie szybko: trasy poza ekranem startowym są ładowane leniwie, fonty mają preload, a w `index.html` nie ma niczego, co blokuje renderowanie.

**Kontekst:** audyt poz. 17: prototyp importuje 10 widoków statycznie w `legacy/pielgrzym-vue/src/router.js:2-11` i produkuje jeden plik JS + jeden CSS (plus dynamiczny chunk `svguitar`). Audyt poz. 13: `theme-color` bez `media` powoduje biały błysk przy starcie w trybie ciemnym. ADR-0005 pkt 7 wymaga `font-display: swap` i preloadu, żeby nie było przesunięć układu. F-02 wprowadza lazy trasy w kodzie — to zadanie domyka pomiar i pozostałe elementy krytycznej ścieżki.

**Zależy od:** F-01, F-02, P-02

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| zmień | `apps/web/index.html` | preload fontu i ikon, `theme-color` z `media`, brak blokujących `<link rel="stylesheet">` do zewnętrznych zasobów |
| zmień | `apps/web/vite.config.ts` | `build.rollupOptions.output.manualChunks`: `vue`, `vuetify`, `leaflet`, `svguitar` osobno; `build.cssCodeSplit: true` |
| zmień | `apps/web/src/app/router/routes.ts` | weryfikacja, że każdy widok poza `PlanView` jest ładowany przez `() => import()` |
| utwórz | `apps/web/src/app/plugins/earlyTheme.ts` | ustawienie motywu i skali tekstu przed pierwszym renderem (bez migotania) |
| utwórz | `docs/architecture/wydajnosc.md` | tabela budżetów i wyników po optymalizacji |

**Jak to zrobić (kroki):**
1. Podziel bundle: `vuetify` (osobny chunk), `leaflet` (ładowany tylko z `/mapa` przez dynamiczny import), `svguitar` (już dynamiczny w `ChordDiagram`), resztę aplikacji. Nie wydzielaj zbyt wielu chunków — każdy to dodatkowe żądanie; cel: initial ≤ 250 kB gzip.
2. `earlyTheme.ts`: inline skrypt w `index.html` (albo moduł ładowany przed `main.ts`) odczytuje `ordynariat:prefs` i ustawia `data-theme` oraz `--utd-font-scale` PRZED pierwszym malowaniem — eliminuje białe mignięcie (audyt poz. 13) i przesunięcie układu.
3. `index.html`: `preload` dla Poppins 400 i ikon; brak `preconnect` do zewnętrznych domen (fonty są lokalne — P-02); `theme-color` z `media` dla jasnego i ciemnego.
4. Zweryfikuj, że `Leaflet` nie trafia do initial chunku: `/plan` nie może pobierać kodu mapy.
5. Ustaw `build.target: 'es2022'` i `build.sourcemap: false` na produkcji (mapy źródłowe tylko na staging).
6. Zmierz wyniki i wpisz do `docs/architecture/wydajnosc.md`: rozmiar initial JS przed i po, liczba chunków, LCP na 4G.
7. Nie dodawaj „preloadu wszystkiego” — preload zasobów używanych dopiero po interakcji obniża wyniki (Lighthouse zgłosi `unused preload`).

**Kontrakt / interfejsy:**
- `applyEarlyPrefs(): void` — funkcja wywoływana przed `mount()`; czyta wyłącznie `ordynariat:prefs` i nie wykonuje żadnych żądań sieciowych.
- Podział chunków: `vendor-vue`, `vendor-vuetify`, `vendor-leaflet`, `vendor-svguitar`, `app` — nazwy stabilne, używane w raporcie P-10.
- Zasada: żaden widok poza ekranem startowym nie jest w initial chunku (test).

**Testy (obowiązkowe):**
- `apps/web/src/app/__tests__/chunks.spec.ts`: analiza `dist/.vite/manifest.json` — `vendor-leaflet` i `vendor-svguitar` NIE są importowane przez wejście `index`; suma gzip wejścia ≤ 250 kB.
- `apps/web/src/app/__tests__/earlyTheme.spec.ts`: przy `ordynariat:prefs.theme = 'dark'` funkcja ustawia `data-theme="dark"` przed renderem; przy uszkodzonym wpisie nie rzuca.
- Test negatywny: `index.html` nie zawiera ani jednego `<link rel="stylesheet">` do domeny zewnętrznej i ani jednego `<script src>` blokującego (bez `defer`/`type="module"`).
- Komenda: `npm run test -w @ordynariat/web -- chunks earlyTheme`.

**Kryteria akceptacji:**
- [ ] `/plan` nie pobiera kodu Leaflet ani `svguitar` (dowód: zakładka Network).
- [ ] Initial JS ≤ 250 kB gzip po podziale chunków (dowód z P-08).
- [ ] Brak białego mignięcia przy starcie w trybie ciemnym (nagranie lub zrzut z profilowaniem).
- [ ] `docs/architecture/wydajnosc.md` zawiera tabelę przed/po.

**Dowód wykonania (wymagany w PR):**
- `node scripts/check-bundle-size.mjs` → wklejona tabela chunków z rozmiarami gzip.
- Zrzut ekranu zakładki Network dla trasy `/plan` (brak `leaflet`).
- Tabela przed/po z `docs/architecture/wydajnosc.md`.

**ADR:** ADR-0005 pkt 7 (brak przesunięć layoutu, preload fontów), AGENTS.md §8.4 (lazy trasy), ADR-0007 (podział na aplikacje jako główna optymalizacja rozmiaru).
**Ryzyka / uwagi:** Nadmierny podział chunków zwiększa liczbę żądań i pogarsza LCP na wolnym łączu — trzymaj się pięciu grup. Po dodaniu nowej zależności sprawdź, czy nie trafiła do initial chunku.

---

## P-10 — Pomiar i raport realnego czasu pierwszego renderu

**Cel:** projekt mierzy realny czas pierwszego renderu (nie tylko wyniki Lighthouse w CI): zbiera znaczniki `PerformanceNavigationTiming` i `first-contentful-paint`, zapisuje je lokalnie i publikuje w raporcie CI porównywanym z poprzednim wydaniem.

**Kontekst:** wymaganie właściciela brzmi „odpowiednio włączać i renderować UI z minimalnym poślizgiem czasowym” (`README.md` §1), ale prototyp nie ma żadnego pomiaru — `console.*` nie występuje ani razu (audyt poz. 18), więc nie ma danych o tym, ile faktycznie trwa start na telefonie w trasie. ADR-0005 pkt 7 definiuje budżety, ale Lighthouse mierzy środowisko CI z throttlingiem, a nie realne urządzenia użytkowników.

**Zależy od:** P-08, P-09

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/web/src/app/performance/firstRender.ts` | `measureFirstRender()` — zbiera znaczniki i zapisuje lokalnie |
| utwórz | `apps/web/src/app/performance/report.ts` | `getPerformanceReport()` dla ekranu statusu |
| utwórz | `tests/lighthouse/report.mjs` | skrypt porównujący bieżący raport z bazowym |
| zmień | `.github/workflows/ci.yml` | publikacja raportu jako artefakt + komentarz z wynikiem |
| zmień | `apps/admin/src/features/status/views/SystemStatusView.vue` | kafelek „średni czas pierwszego renderu z ostatnich 50 sesji” — dane z API (opcjonalne) |

**Jak to zrobić (kroki):**
1. `measureFirstRender()`: po `DOMContentLoaded` odczytaj `performance.getEntriesByType('navigation')` i `performance.getEntriesByName('first-contentful-paint')`; policz `timeToFirstByte`, `domContentLoaded`, `firstContentfulPaint`, `loadEventEnd`.
2. Zapisuj wynik w `ordynariat:perf` jako tablicę ostatnich 50 pomiarów (tylko liczby i znacznik czasu; ZERO danych osobowych, ZERO identyfikatorów urządzenia).
3. Nie wysyłaj pomiarów na żaden zewnętrzny serwer (AGENTS.md §5: zakaz telemetrii bez zgody). Wysyłka do własnego API jest opcjonalna i wymaga osobnej decyzji — na razie pomiar zostaje lokalny i widoczny w `/ustawienia` („stan aplikacji”).
4. `tests/lighthouse/report.mjs`: czyta bieżący raport Lighthouse JSON i plik bazowy `tests/lighthouse/baseline.json`, wypisuje tabelę zmian LCP/CLS/TBT/rozmiaru JS i failuje, gdy najniższe LCP trasy przekroczy limit z `wydajnosc.md`.
5. W CI publikuj raport jako artefakt i wklejaj podsumowanie jako komentarz w PR (`actions/github-script`) — bez komentarza wyniki giną w logach.
6. Aktualizacja bazy (`baseline.json`) wyłącznie świadomym commitem z uzasadnieniem w opisie PR — inaczej bramka „przyzwyczaja się” do regresji.
7. Dodaj do `docs/architecture/wydajnosc.md` sekcję „Jak zmierzyć samemu”: `npm run build && npx vite preview`, profilowanie w DevTools, tabela oczekiwanych wartości.

**Kontrakt / interfejsy:**
- `interface FirstRenderMetrics { ttfBMs: number; domContentLoadedMs: number; firstContentfulPaintMs: number; loadEventEndMs: number; recordedAt: string }`
- `measureFirstRender(): FirstRenderMetrics | null` — zwraca `null`, gdy API `Performance` niedostępne; nie rzuca.
- `getPerformanceReport(): { samples: FirstRenderMetrics[]; median: FirstRenderMetrics | null }`
- Klucz `ordynariat:perf`: tablica maksymalnie 50 wpisów; `tests/lighthouse/baseline.json`: `{ lcpMs, cls, tbtMs, initialJsKb }`.

**Testy (obowiązkowe):**
- `apps/web/src/app/performance/__tests__/firstRender.spec.ts` (zamockowane `performance`): (a) poprawne znaczniki dają obiekt z czterema liczbami; (b) brak `first-contentful-paint` → pole `null`, brak wyjątku; (c) zapis ogranicza tablicę do 50 wpisów (najstarszy wypada).
- `tests/lighthouse/__tests__/report.spec.ts`: raport z LCP ponad limit z `wydajnosc.md` kończy się kodem 1; lepszym o 5% — kodem 0.
- Test negatywny: w `ordynariat:perf` nie ma żadnych pól identyfikujących użytkownika (asercja na klucze obiektu).
- Komenda: `npm run test -w @ordynariat/web -- firstRender`, `node tests/lighthouse/report.mjs`.

**Kryteria akceptacji:**
- [ ] Każde uruchomienie aplikacji zapisuje pomiar pierwszego renderu lokalnie (dowód: zawartość `ordynariat:perf`).
- [ ] Pomiary nie są wysyłane na zewnątrz i nie zawierają danych osobowych.
- [ ] CI publikuje raport porównawczy i blokuje merge przy regresji LCP ponad limit z `wydajnosc.md`.
- [ ] `docs/architecture/wydajnosc.md` opisuje, jak powtórzyć pomiar lokalnie.

**Dowód wykonania (wymagany w PR):**
- `node tests/lighthouse/report.mjs` → wklejona tabela porównania z bazą.
- Zrzut ekranu `localStorage` z kluczem `ordynariat:perf` (widoczne wyłącznie liczby i znaczniki czasu).
- Zrzut ekranu ekranu „Stan aplikacji” w ustawieniach z medianą pomiarów.

**ADR:** ADR-0005 pkt 7 (budżety i pomiar), AGENTS.md §5 (zakaz telemetrii bez zgody), ADR-0010 (brak danych osobowych w pomiarach).
**Ryzyka / uwagi:** Pomiar na urządzeniu deweloperskim nie odpowiada telefonowi w trasie — raport traktuj jako sygnał regresji, nie jako wartość bezwzględną. Nie dodawaj zewnętrznego dostawcy analityki bez ADR-a i zgody człowieka.

