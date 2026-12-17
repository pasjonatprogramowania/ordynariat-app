# E2 — Frontend aplikacji pielgrzyma

- **Cel epiku:** dostarczyć aplikację SPA/PWA pielgrzyma w `apps/web` (Vue 3.5 + Vuetify 4 + TypeScript strict) z warstwą danych offline-first, logowaniem OTP i pełnym pokryciem funkcji prototypu `legacy/pielgrzym-vue`.
- **Wartość dla użytkownika:** pielgrzym widzi plan dnia, modlitwy, śpiewnik i mapę natychmiast — także w lesie bez zasięgu — a zapis na pielgrzymkę zajmuje kilka minut na telefonie.
- **Zależne epiki:** wymaga E1 (kolekcje, migracje, hooki OTP, reguły dostępu w `apps/api`). E3 korzysta z `packages/ui`, `packages/shared` i `packages/api-client` zbudowanych tutaj. E4 rozbudowuje PWA tego epiku, E6 testuje ten epik, E9 dokumentuje go.
- **Definicja ukończenia epiku (DoD):**
  - [ ] `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build` przechodzą dla `@ordynariat/web` (wklejony wynik).
  - [ ] Wszystkie 19 tras z tabeli w F-02 działa po odświeżeniu strony (test E2E deep-link), nieznana trasa pokazuje widok 404.
  - [ ] Logowanie OTP przechodzi end-to-end bez hasła; po odświeżeniu strony w trakcie odliczania stan „kod wysłany" jest odtworzony z `localStorage`.
  - [ ] Aplikacja renderuje plan i śpiewnik z cache bez sieci; UI nie czeka na sieć, gdy dane są w cache.
  - [ ] Initial JS < 250 kB gzip przy starcie na `/plan` (dowód z P-08).

## Podsumowanie zadań

| ID | Zadanie | Zależy od | Rozmiar | Pliki (główne) |
| --- | --- | --- | --- | --- |
| F-01 | Szkielet `apps/web`: Vite 7, TS strict, Vuetify 4, i18n, Pinia, Vitest, lint | — | L | `apps/web/vite.config.ts`, `apps/web/src/main.ts` |
| F-02 | Router history, struktura features, lazy trasy, 404, guardy, tytuł dokumentu | F-01 | L | `apps/web/src/app/router/index.ts` |
| F-03 | `packages/shared`: typy domenowe, schematy zod, mapowania DTO | F-01 | L | `packages/shared/src/**` |
| F-04 | `packages/api-client`: klient PocketBase, typowane repozytoria, timeout, retry, `Result` | F-03 | L | `packages/api-client/src/**` |
| F-05 | `packages/ui`: motyw Vuetify, tokeny CSS, komponenty wspólne | F-01 | M | `packages/ui/src/**` |
| F-06 | Warstwa cache offline (IndexedDB) z wersją schematu, TTL i stanem błędu | F-04 | L | `packages/api-client/src/cache/**` |
| F-07 | Ekran logowania OTP: e-mail, kod, odliczanie, odtworzenie stanu po odświeżeniu | F-02, F-04, F-05 | L | `apps/web/src/features/auth/**` |
| F-08 | Sesja: token, odświeżanie, wylogowanie, wygaśnięcie, obsługa 401 | F-04, F-07 | M | `apps/web/src/features/auth/stores/session.ts` |
| F-09 | Wybór pielgrzymki (multi-pilgrimage) i widoczny kontekst w UI | F-06, F-08 | M | `apps/web/src/features/pilgrimage/**` |
| F-10 | Formularz zapisu na pielgrzymkę z walidacją i zgodami RODO | F-03, F-09 | L | `apps/web/src/features/registration/**` |
| F-11 | „Moje konto": podgląd, edycja, eksport danych, usunięcie konta | F-08, F-10 | M | `apps/web/src/features/account/**` |
| F-12 | Plan pielgrzyma z backendu (zastępuje `PlanView.vue` i `plan.json`) | F-04, F-06, F-09 | M | `apps/web/src/features/plan/**` |
| F-13 | Szczegóły wydarzenia, szyna czasu i typ wydarzenia | F-12 | M | `apps/web/src/features/plan/views/EventView.vue` |
| F-14 | Modlitwy z backendu (koniec importu `prayers.json` w widoku) | F-04, F-09 | M | `apps/web/src/features/prayers/**` |
| F-15 | Śpiewnik z wyszukiwaniem i filtrem, dane z backendu | F-04, F-09 | M | `apps/web/src/features/songbook/**` |
| F-16 | Widok pieśni: `ChordDiagram`, kolor z tokenu, stepper czcionki | F-05, F-15 | M | `apps/web/src/features/songbook/views/SongView.vue` |
| F-17 | Mapa (Leaflet): warstwy, punkty z backendu, geolokalizacja, escapowanie popupów | F-04, F-09 | L | `apps/web/src/features/map/**` |
| F-18 | Zapisane punkty: potwierdzenie usunięcia i undo | F-17 | S | `apps/web/src/features/map/views/SavedPointsView.vue` |
| F-19 | Kontakt, aktualności i dokumenty z backendu (koniec danych-atrap) | F-04, F-09 | M | `apps/web/src/features/contact/**`, `apps/web/src/features/news/**` |
| F-20 | Ustawienia: motyw z `prefers-color-scheme`, duży tekst dla wszystkich elementów, język | F-01, F-05 | M | `apps/web/src/features/settings/**` |
| F-21 | Dostępność WCAG 2.1 AA (fokus, etykiety, role, kontrast, skip-link) | F-07, F-12, F-15, F-17, F-20 | L | `apps/web/src/app/layout/**`, `packages/ui/src/**` |
| F-22 | i18n: `locales/pl.json`, test brakujących kluczy, pluralizacja PL | F-21 | M | `apps/web/src/locales/pl.json`, `tests/unit/i18n/**` |

---

## F-01 — Szkielet `apps/web`: Vite 7, TS strict, Vuetify 4, i18n, Pinia, Vitest, lint

**Cel:** powstaje działający workspace `@ordynariat/web` z jednolitym stosem: Vite 7, TypeScript w trybie `strict`, Vuetify 4 z `vite-plugin-vuetify` w trybie `autoImport`, `vue-i18n`, Pinia, Vitest i ESLint/Prettier. To fundament, na którym stoi każde kolejne zadanie E2 i E3.

**Kontekst:** prototyp ma `legacy/pielgrzym-vue/vite.config.js` (3 linie: `base: './'`, plugin vue — brak aliasów, brak `build.target`), brak `tsconfig.json` i brak konfiguracji lintera (`docs/recon/01-frontend-audit.md`, dług techniczny poz. 3 i 4). `README.md` §3 obiecuje Vuetify 4 i TypeScript, których prototyp nie ma (poz. 24). `vite-plugin-pwa@2` wymaga `vite ^7 || ^8` i `node >= 20.19`, więc upgrade Vite jest częścią tego zadania (ADR-0004, sekcja „Neutralne”). Katalog `apps/web/src/features/` istnieje dziś jako pusty `.gitkeep`.

**Zależy od:** —

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/web/package.json` | nazwa `@ordynariat/web`, skrypty `dev/build/preview/test/typecheck/lint`, zależności runtime i dev |
| utwórz | `apps/web/vite.config.ts` | `base` z `VITE_BASE_PATH`, pluginy `vue()` i `vuetify({ autoImport: true, styles: { configFile: 'src/styles/settings.scss' } })`, aliasy `@`, `@shared`, `@ui`, `@api-client` |
| utwórz | `apps/web/tsconfig.json`, `apps/web/tsconfig.node.json` | `strict: true`, `noUncheckedIndexedAccess`, `paths` dla aliasów, `types: ['vite/client']` |
| utwórz | `apps/web/index.html` | `lang="pl"`, `theme-color` z `media` dla trybu ciemnego, tytuł domyślny, `<div id="app">` |
| utwórz | `apps/web/src/main.ts` | bootstrap: Pinia → router → i18n → Vuetify → `mount('#app')` |
| utwórz | `apps/web/src/app/App.vue` | tymczasowa powłoka `v-app` z `<RouterView />` (właściwy layout w F-21/F-05) |
| utwórz | `apps/web/src/locales/pl.json` | pusty słownik z sekcjami `common`, `app`, `errors` (rozrasta się w kolejnych zadaniach) |
| utwórz | `apps/web/src/i18n/index.ts` | `createI18n({ legacy: false, locale: 'pl', fallbackLocale: 'pl' })` |
| utwórz | `apps/web/vitest.config.ts` | `environment: 'jsdom'`, `server.deps.inline: ['vuetify']`, `setupFiles` (szczegóły w T-01) |
| utwórz | `apps/web/.env.example` | `VITE_BASE_PATH=/`, `VITE_PB_URL=http://localhost:8090`, `VITE_APP_ENV=development` |
| utwórz | `eslint.config.js` (root) | flat config: `@eslint/js`, `eslint-plugin-vue`, `typescript-eslint`, zakaz `any` i `v-html` |
| zmień | `package.json` (root) | dodaj `apps/web` do `workspaces` (już jest), ustaw `overrides` dla `vue` i `vuetify` |

**Jak to zrobić (kroki):**
1. Utwórz `apps/web/package.json`: `"name": "@ordynariat/web"`, `"private": true`, `"type": "module"`, skrypty `dev` (`vite --port 5173`), `build` (`vue-tsc --noEmit && vite build`), `preview`, `test` (`vitest run`), `typecheck` (`vue-tsc --noEmit`), `lint` (`eslint src tests`).
2. Zależności runtime: `vue@^3.5`, `vue-router@^4`, `pinia@^3`, `vuetify@^4.2`, `vue-i18n@^10`, `@ordynariat/shared`, `@ordynariat/ui`, `@ordynariat/api-client` (wszystkie jako `"*"` — npm workspaces). Dev: `vite@^7`, `@vitejs/plugin-vue`, `vite-plugin-vuetify@>=2.1`, `typescript@^5.6`, `vue-tsc`, `vitest`, `@vue/test-utils`, `jsdom`, `resize-observer-polyfill`, `sass`.
3. W `vite.config.ts` ustaw `base: process.env.VITE_BASE_PATH ?? '/'` (NIE kopiuj `base: './'` z `legacy/pielgrzym-vue/vite.config.js` — ADR-0007 wymaga ścieżek absolutnych dla `/admin/` i fallbacku SPA).
4. Skonfiguruj aliasy przez `resolve.alias`: `'@' -> /src`, `'@shared' -> ../../packages/shared/src`, `'@ui' -> ../../packages/ui/src`, `'@api-client' -> ../../packages/api-client/src`. Te same aliasy wpisz w `tsconfig.json` (`compilerOptions.paths`).
5. W `main.ts` zamontuj w kolejności: `createPinia()`, `router`, `i18n`, `vuetify` (`createVuetify({ theme })` z F-05), a na końcu `app.mount('#app')`.
6. Utwórz `apps/web/README.md` z sekcją „Konwencje”: aliasy, prefiks klas `utd-`, konwencja `data-testid="obszar-element"` oraz zakaz kolorów heksadecymalnych w komponentach (AGENTS.md §8.3).
7. Uruchom `npm install` w katalogu głównym, potem bramkę jakości z AGENTS.md §9.

**Kontrakt / interfejsy:**
- Nazwa workspace: `@ordynariat/web`; port dev `5173`; skrypty `dev`, `build`, `preview`, `test`, `typecheck`, `lint`.
- Zmienna `VITE_BASE_PATH` (web: `/`, admin: `/admin/`) i `VITE_PB_URL` (adres PocketBase) — źródło: `.env.example`.
- Aliasy importu: `@/*`, `@shared/*`, `@ui/*`, `@api-client/*`.
- Konwencja selektorów testowych: `data-testid="<obszar>-<element>"` (np. `login-email-input`, `plan-event-<id>`).
- `apps/web/src/i18n/index.ts` eksportuje `i18n` (instancja) i typ `MessageSchema` z `pl.json`.

**Testy (obowiązkowe):**
- `apps/web/src/app/__tests__/App.spec.ts`: montuje `App` z pluginami (Vuetify, i18n, Pinia, router-atrapa) i sprawdza, że renderuje `v-app` bez ostrzeżeń konsoli; wynik: 1 test zielony.
- `apps/web/src/i18n/__tests__/i18n.spec.ts`: `t('app.name')` zwraca niepusty string po polsku; nieznany klucz zwraca sam klucz (`missingWarn` włączony tylko w dev).
- Test negatywny (`apps/web/src/__tests__/no-hardcoded-any.spec.ts`): skan `src/**/*.{ts,vue}` i fail przy wystąpieniu `": any"` lub `as any` (AGENTS.md §8.2).
- Komenda: `npm run test -w @ordynariat/web`, `npm run typecheck -w @ordynariat/web`, `npm run lint`.

**Kryteria akceptacji:**
- [ ] `npm run build -w @ordynariat/web` kończy się sukcesem i tworzy `apps/web/dist/index.html` z absolutnymi ścieżkami `/assets/...`.
- [ ] `npm run typecheck -w @ordynariat/web` przechodzi przy `strict: true`.
- [ ] `npm run lint` w katalogu głównym przechodzi bez błędów i bez wyłączonych reguł.
- [ ] W `apps/web/src` nie ma ani jednego koloru heksadecymalnego ani stringu widocznego dla użytkownika poza `locales/pl.json`.
- [ ] `npm ls vue vuetify vite` pokazuje dokładnie jedną wersję każdego pakietu w całym monorepo.

**Dowód wykonania (wymagany w PR):**
- `npm install && npm run lint && npm run typecheck && npm run build -w @ordynariat/web` → wklejony fragment z `✓ built in ...` i tabelą rozmiarów chunków.
- `npm run dev` → zrzut ekranu `http://localhost:5173` z widoczną powłoką `v-app` i polskim tytułem.
- `npm run test -w @ordynariat/web` → wklejony wynik z liczbą testów.

**ADR:** ADR-0001 (workspaces), ADR-0004 (Vuetify 4 + upgrade Vite 7), ADR-0005 (PWA w F-01 tylko przygotowuje `base`), ADR-0008 (i18n od pierwszego commita).
**Ryzyka / uwagi:** `vite-plugin-pwa@2` nie zadziała z Vite 5/6 — pin `vite@^7` jest obowiązkowy. Dokumentacja Vuetify w sieci dotyczy w większości wersji 3.x — sprawdzaj dokumentację dla wersji z `package.json`. Nie dodawaj Tailwind CSS (ADR-0004). Nie przenoś `border-radius: 0 !important` z `legacy/pielgrzym-vue/src/style.css:16` — radius ustawia się zmienną SASS w F-05.

---

## F-02 — Router history, struktura features, lazy trasy, 404, guardy, tytuł dokumentu

**Cel:** powstaje jedyny router aplikacji w trybie history ze wszystkimi trasami polskimi z ADR-0007, leniwym ładowaniem widoków, widokiem 404, `scrollBehavior`, guardami (auth, kontekst pielgrzymki) i aktualizacją `document.title` per trasa.

**Kontekst:** prototyp używa `createWebHashHistory()` (`legacy/pielgrzym-vue/src/router.js:1,30`), ma 15 rekordów tras, 10 widoków importowanych statycznie, zero guardów, brak `scrollBehavior` i brak trasy catch-all (`docs/recon/01-frontend-audit.md`, dług techniczny poz. 1, 16, 17). Skutki: adresy z `#`, pusty ekran przy nieznanej trasie, stały `document.title` z `index.html:6`, brak jakiejkolwiek kontroli dostępu. ADR-0007 ustala history mode, dwie aplikacje i czytelne adresy polskie.

**Zależy od:** F-01

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/web/src/app/router/index.ts` | `createRouter({ history: createWebHistory(import.meta.env.BASE_URL), routes, scrollBehavior })` |
| utwórz | `apps/web/src/app/router/routes.ts` | pełna tabela tras z `meta` |
| utwórz | `apps/web/src/app/router/guards.ts` | `requireAuth`, `requirePilgrimage`, `redirectIfAuthenticated` |
| utwórz | `apps/web/src/app/router/useDocumentTitle.ts` | ustawianie `document.title` z `meta.titleKey` |
| utwórz | `apps/web/src/features/errors/views/NotFoundView.vue` | widok 404 z linkiem do `/plan` i przyciskiem „Wróć” |
| utwórz | katalogi `apps/web/src/features/{auth,plan,prayers,songbook,map,registration,account,contact,news,documents,settings,errors}/` | szkielet feature: `views/`, `components/`, `stores/`, `composables/` |
| utwórz | `apps/web/src/features/*/index.ts` | publiczne API feature (barrel) — router importuje tylko stąd |

**Jak to zrobić (kroki):**
1. Zdefiniuj `RouteMeta`: `{ titleKey: string; requiresAuth?: boolean; requiresPilgrimage?: boolean; guestOnly?: boolean }`.
2. Wpisz trasy dokładnie według tabeli tras poniżej; każdy widok ładuj przez `() => import('@/features/<f>/views/<X>.vue')` (zakaz importów statycznych poza `App.vue`).
3. Dodaj trasę catch-all `/:pathMatch(.*)*` → `NotFoundView` z `meta.titleKey = 'errors.notFoundTitle'`. Zakaz cichego przekierowania na `/` (ADR-0007 pkt 9).
4. Zaimplementuj `scrollBehavior(to, from, savedPosition)`: `savedPosition` → ta pozycja; `to.hash` → `{ el: to.hash, behavior: 'smooth' }` tylko gdy `prefers-reduced-motion` nie jest ustawione; w pozostałych przypadkach `{ top: 0 }`.
5. W `beforeEach`: (a) ustaw `document.title = `${t(meta.titleKey)} — ${t('app.name')}``; (b) gdy `meta.guestOnly` i sesja istnieje → `/plan`; (c) gdy `meta.requiresAuth` bez sesji → `/logowanie?redirect=<pełna ścieżka>`; (d) gdy `meta.requiresPilgrimage` bez wybranego kontekstu → `/plan` z komunikatem `pilgrimage.selectFirst` (guard czyta store z F-08/F-09, nie `localStorage` bezpośrednio).
6. Dodaj `afterEach` czyszczący błędy formularzy przy zmianie trasy (`formErrors.reset()`).
7. Brak przekierowań z adresów prototypu: `#/plan` nigdy nie dociera do serwera, więc router go nie zobaczy — zamiast przekierowań jeden widok 404 (decyzja domykająca ADR-0007 pkt 10).

**Kontrakt / interfejsy:**
| Ścieżka | Nazwa trasy | Widok | `meta.titleKey` | Auth | Kontekst pielgrzymki |
| --- | --- | --- | --- | --- | --- |
| `/` | `home` | redirect → `/plan` | — | — | — |
| `/logowanie` | `login` | `LoginView` | `auth.loginTitle` | nie | nie |
| `/logowanie/kod` | `login-code` | `OtpCodeView` | `auth.codeTitle` | nie | nie |
| `/plan` | `plan` | `PlanView` | `plan.title` | tak | tak |
| `/plan/:id` | `plan-event` | `EventView` | `plan.eventTitle` | tak | tak |
| `/modlitwy` | `prayers` | `PrayersView` | `prayers.title` | tak | tak |
| `/modlitwy/:id` | `prayer-detail` | `PrayerDetailView` | `prayers.detailTitle` | tak | tak |
| `/spiewnik` | `songbook` | `SongbookView` | `songbook.title` | tak | tak |
| `/spiewnik/:slug` | `song` | `SongView` | `songbook.songTitle` | tak | tak |
| `/mapa` | `map` | `MapView` | `map.title` | tak | tak |
| `/mapa/punkty` | `map-points` | `SavedPointsView` | `map.savedTitle` | tak | tak |
| `/zapis` | `registration` | `RegistrationView` | `registration.title` | tak | tak |
| `/moje-konto` | `account` | `MyAccountView` | `account.title` | tak | nie |
| `/kontakt` | `contact` | `ContactView` | `contact.title` | tak | tak |
| `/aktualnosci` | `news` | `NewsView` | `news.title` | tak | tak |
| `/aktualnosci/:id` | `news-detail` | `NewsDetailView` | `news.detailTitle` | tak | tak |
| `/dokumenty` | `documents` | `DocumentsView` | `documents.title` | tak | tak |
| `/ustawienia` | `settings` | `SettingsView` | `settings.title` | nie | nie |
| `/:pathMatch(.*)*` | `not-found` | `NotFoundView` | `errors.notFoundTitle` | nie | nie |

- `/ustawienia` jest publiczna celowo: duży tekst i motyw muszą być dostępne przed zalogowaniem (F-20).
- Identyfikator pielgrzymki nie występuje w ścieżce (ADR-0007 pkt 8) — kontekst trzyma store z F-09.
- Guardy: `requireAuth`, `requirePilgrimage`, `redirectIfAuthenticated`, wszystkie z `apps/web/src/app/router/guards.ts`.

**Testy (obowiązkowe):**
- `apps/web/src/app/router/__tests__/guards.spec.ts`: (a) brak sesji + trasa `requiresAuth` → przekierowanie na `/logowanie?redirect=/zapis`; (b) brak kontekstu pielgrzymki + trasa `requiresPilgrimage` → `/plan` i komunikat; (c) zalogowany wchodzi na `/logowanie` → `/plan`.
- `apps/web/src/app/router/__tests__/routes.spec.ts`: dla każdej z 19 tras sprawdza, że `meta.titleKey` istnieje w `pl.json` (asercja na słowniku) i że komponent jest funkcją (lazy).
- Test negatywny: nieznana ścieżka `/nie-ma-takiej` → `not-found`, NIE `home`; wynik: `route.name === 'not-found'`.
- Komenda: `npm run test -w @ordynariat/web -- router`.

**Kryteria akceptacji:**
- [ ] Wejście bezpośrednio na `http://localhost:5173/spiewnik/barka` i odświeżenie (F5) renderuje widok pieśni, nie 404 (dowód z T-10).
- [ ] `document.title` zmienia się przy każdej zmianie trasy i wraca do tytułu domyślnego w 404.
- [ ] Żaden widok poza ekranem startowym nie jest importowany statycznie (weryfikacja: `grep -c "import.*views" apps/web/src/app/router/routes.ts` = 0).
- [ ] Zablokowana trasa nie „mruga” widokiem docelowym przed przekierowaniem.

**Dowód wykonania (wymagany w PR):**
- `npx playwright test tests/e2e/deep-link-refresh.spec.ts` → wynik `1 passed` (plik powstaje w T-10).
- Zrzut ekranu widoku 404 dla adresu `/nie-ma-takiej`.
- `npm run test -w @ordynariat/web -- router` → wklejony wynik.

**ADR:** ADR-0007 (history mode, dwie aplikacje, trasy PL, brak segmentu pielgrzymki w ścieżce).
**Ryzyka / uwagi:** Bez fallbacku SPA w Caddy (D-04) odświeżenie głębokiego adresu zwróci 404 z serwera — to wymaga wspólnego wdrożenia z D-04. Nie dodawaj `beforeEnter` per trasa, gdy wystarczy `meta` + jeden `beforeEach`.

---

## F-03 — `packages/shared`: typy domenowe, schematy zod, mapowania DTO

**Cel:** powstaje jedyne źródło typów domenowych, walidacji zod i mapowań rekordów PocketBase na modele aplikacji. Dzięki temu `apps/web` i `apps/admin` nie definiują drugi raz tego samego typu, a dane z sieci i z `localStorage` są walidowane przed użyciem.

**Kontekst:** prototyp nie ma TypeScriptu ani schematów: props deklarowane jako `String` (`legacy/pielgrzym-vue/src/views/EventView.vue:39`, `PrayerDetailView.vue:20`, `SongView.vue:26`), JSON bez schematu, `chords[c]` bez typów (`docs/recon/01-frontend-audit.md`, dług techniczny poz. 3). Kształty danych prototypu są znane i opisane w audycie (`songs.json`, `plan.json`, `prayers.json`, `places.json`), ale brak w nich `pilgrimageId` i dat ISO (poz. 5 i 9). AGENTS.md §8.2 wymaga, żeby typy domenowe żyły wyłącznie w `packages/shared/src/types/`, a dane z zewnątrz przechodziły przez zod.

**Zależy od:** F-01

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `packages/shared/package.json` | nazwa `@ordynariat/shared`, `private: true`, `type: module`, eksport źródeł (bez kroku build — ADR-0001 pkt 6) |
| utwórz | `packages/shared/src/types/domain.ts` | `Pilgrimage`, `Group`, `Participant`, `Day`, `Event`, `EventType`, `Song`, `Prayer`, `MapPoint`, `NewsItem`, `DocumentFile`, `ContactPerson`, `CommunicationGroup`, `Consent` |
| utwórz | `packages/shared/src/types/api.ts` | `Result<T>`, `AppError`, `Paginated<T>`, `ListQuery` |
| utwórz | `packages/shared/src/schemas/*.ts` | schematy zod: `pilgrimageSchema`, `participantSchema`, `eventSchema`, `songSchema`, `prayerSchema`, `mapPointSchema`, `consentSchema` |
| utwórz | `packages/shared/src/schemas/forms/*.ts` | `registrationFormSchema`, `participantEditSchema`, `emailSchema`, `otpCodeSchema` |
| utwórz | `packages/shared/src/mappers/*.ts` | `toPilgrimage`, `toParticipant`, `toDay`, `toEvent`, `toSong`, `toPrayer`, `toMapPoint`, `toNewsItem`, `toDocumentFile`, `toContactPerson` |
| utwórz | `packages/shared/src/constants/collections.ts` | `COLLECTIONS` (jedno miejsce z nazwami kolekcji) |
| utwórz | `packages/shared/src/constants/limits.ts` | `OTP_TTL_MINUTES = 15`, `OTP_RESEND_SECONDS = 60`, `OTP_MAX_PER_HOUR = 5`, `OTP_MAX_ATTEMPTS = 5`, `OTP_MAX_PER_IP_PER_HOUR = 20`, `API_TIMEOUT_MS = 3000`, `CACHE_SCHEMA_VERSION = 1` |
| utwórz | `packages/shared/src/utils/*.ts` | `formatDatePl`, `parseTimeToMinutes`, `slugify`, `maskEmail` |
| utwórz | `packages/shared/src/validation/messages.ts` | komunikaty walidacji jako klucze i18n (np. `validation.email`), nie jako gotowe zdania |

**Jak to zrobić (kroki):**
1. Zdefiniuj typy domenowe z polami obowiązkowo `readonly` w interfejsach, bez `any`; identyfikatory typuj jako `string` (PocketBase ID), daty jako `string` w ISO 8601 UTC.
2. Zdefiniuj `Result<T>` i `AppError` dokładnie tak, jak w kontrakcie poniżej — to typ zwracany przez całą warstwę danych (F-04).
3. Każdy schemat zod opisuje surowy rekord PocketBase (`z.object({ id: z.string(), ... })`) i eksportuje typ przez `z.infer`; schemat formularza jest osobny od schematu rekordu.
4. Mapowania `toX(record: unknown): Result<X>`: najpierw `schema.safeParse(record)`, przy błędzie zwróć `{ ok: false, error: { kind: 'validation', ... } }`, przy sukcesie zbuduj model domenowy (np. `startAt` z `date` + `time` jako ISO, `distanceMeters` jako liczba zamiast tekstu „2,4 km” — audyt poz. 5).
5. `COLLECTIONS` to jedyne miejsce z nazwami kolekcji; zmiana nazwy w migracji E1 to zmiana jednej linii tutaj.
6. Dodaj `packages/shared/src/index.ts` eksportujący publiczne API paczki; import wewnątrz paczki tylko po ścieżkach względnych, z zewnątrz wyłącznie `@ordynariat/shared` (ADR-0001 pkt 2).
7. Uzupełnij `pl.json` w `packages/shared/src/locales/pl.json` o komunikaty walidacji (`validation.*`) — jedno źródło dla obu aplikacji (ADR-0008 pkt 2).

**Kontrakt / interfejsy:**
- `type Result<T> = { ok: true; data: T } | { ok: false; error: AppError }`
- `interface AppError { kind: 'network' | 'timeout' | 'unauthorized' | 'forbidden' | 'validation' | 'server' | 'unknown'; message: string; status?: number; retryable: boolean; details?: ReadonlyArray<{ path: string; messageKey: string }> }`
- `interface ListQuery { page: number; perPage: number; sort?: string; filter?: string; search?: string }`, `interface Paginated<T> { items: T[]; page: number; perPage: number; totalItems: number; totalPages: number }`
- `type EventType = 'pobudka' | 'modlitwa' | 'msza' | 'wyklad' | 'posilek' | 'wymarsz' | 'odpoczynek' | 'inne'`
- `interface Event { readonly id: string; readonly dayId: string; readonly type: EventType; readonly title: string; readonly startAt: string; readonly endAt: string | null; readonly place: string; readonly address: string | null; readonly lat: number | null; readonly lng: number | null; readonly description: string; readonly tips: readonly string[]; readonly liturgicalColor: string | null; readonly contact: ContactPerson | null }`
- `interface Participant { readonly id: string; readonly pilgrimageId: string; readonly groupId: string | null; readonly firstName: string; readonly lastName: string; readonly email: string; readonly phone: string | null; readonly birthDate: string | null; readonly shirtSize: string | null; readonly healthNotes: string | null; readonly emergencyContact: ContactPerson | null; readonly status: 'pending' | 'confirmed' | 'cancelled' | 'waitlist'; readonly createdAt: string; readonly updatedAt: string }`
- `COLLECTIONS = { pilgrimages: 'pilgrimages', groups: 'groups', participants: 'participants', days: 'days', events: 'events', songs: 'songs', prayers: 'prayers', mapPoints: 'map_points', news: 'news', documents: 'documents', contactPersons: 'contact_persons', consents: 'consents', accessLogs: 'access_logs', users: 'users' } as const`
- `OTP_TTL_MINUTES = 15`, `OTP_RESEND_SECONDS = 60`, `API_TIMEOUT_MS = 3000` — wartości z ADR-0003 i AGENTS.md §8.4, używane przez F-04, F-07, R-08.

**Testy (obowiązkowe):**
- `packages/shared/src/mappers/__tests__/toEvent.spec.ts`: rekord z `date: '2027-08-15', time: '06:00'` mapuje się na `startAt` w ISO UTC; rekord bez `lat/lng` daje `null`, nie `NaN`.
- `packages/shared/src/schemas/__tests__/registrationFormSchema.spec.ts`: (a) poprawny formularz przechodzi; (b) brak zgody na dane o zdrowiu przy pielgrzymce, która ich wymaga → błąd na ścieżce `healthConsent`; (c) e-mail bez domeny → błąd `validation.email`; (d) kod OTP `12345` (5 cyfr) → błąd, `123456` → sukces.
- Test negatywny: `toSong({})` zwraca `ok: false` z `kind: 'validation'` i NIE rzuca wyjątku.
- Komenda: `npm run test -w @ordynariat/shared -- --coverage` (próg 70% z ADR-0006 pkt 6).

**Kryteria akceptacji:**
- [ ] `packages/shared` nie ma żadnej zależności od `vue`, `pinia` ani `vuetify` (weryfikacja: `npm ls --workspace @ordynariat/shared`).
- [ ] Każdy mapper ma test dla danych poprawnych i dla danych niepoprawnych.
- [ ] `npm run test -w @ordynariat/shared -- --coverage` pokazuje ≥ 70% linii.
- [ ] Żadna inna paczka nie zawiera własnej definicji typu `Participant` ani `Event`.

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/shared -- --coverage` → wklejony raport pokrycia z liczbą ≥ 70%.
- `npm run typecheck` → wklejony wynik bez błędów.
- Wklejona tabela `COLLECTIONS` i lista eksportów z `packages/shared/src/index.ts`.

**ADR:** ADR-0001 (paczki współdzielone, eksport źródeł); zod wskazany w AGENTS.md §8.2 — bez nowego ADR-a, ale dodanie zależności rozlicz trzema pytaniami z AGENTS.md §7 w opisie PR.
**Ryzyka / uwagi:** Nazwy kolekcji w `COLLECTIONS` MUSZĄ być zgodne z migracjami E1 — rozbieżność rozwiązuje się zmianą tej stałej, nie kodu aplikacji. Nie przenoś `chords.json` do typów domenowych: to format biblioteki `svguitar` i zostaje w bundlu klienta (audyt poz. 6). `packages/shared` nie może importować niczego z `apps/*` (ADR-0001 pkt 1).

---

## F-04 — `packages/api-client`: klient PocketBase, typowane repozytoria, timeout, retry, `Result`

**Cel:** powstaje jedyna warstwa dostępu do danych: klient PocketBase z limitem czasu 3 s, retry z backoffem, jednolitym typem wyniku `Result<T>` i typowanymi repozytoriami per kolekcja. Żaden komponent Vue nie wywołuje `fetch` ani `pb.collection(...)` bezpośrednio.

**Kontekst:** prototyp ma 18-liniowy `legacy/pielgrzym-vue/src/api.js`: `AbortController` z limitem 2500 ms, rzucanie wyjątku przy braku `VITE_API_URL` i połykanie błędów przez `Promise.allSettled` w `src/stores/library.js:50` — brak stanu błędu, brak logu, brak retry (`docs/recon/01-frontend-audit.md`, dług techniczny poz. 8). W produkcji build nigdy nic nie odświeżał i nikt się o tym nie dowiadywał. Wzorzec stale-while-revalidate z `library.js:46-62` (start z cache, sieć tylko odświeża w tle) jest dobry i zostaje zachowany (ADR-0005 pkt 3), ale musi dostać jawne stany i typy.

**Zależy od:** F-03

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `packages/api-client/package.json` | `@ordynariat/api-client`, `private`, `type: module` |
| utwórz | `packages/api-client/src/http.ts` | `request(path, options)`: `AbortController` 3000 ms, retry, mapowanie HTTP na `AppError` |
| utwórz | `packages/api-client/src/result.ts` | `ok()`, `fail()`, `mapResult()`, `unwrapOr()`, `fromHttpStatus()` |
| utwórz | `packages/api-client/src/client.ts` | `createApiClient({ url, timeoutMs })` — konfiguracja PocketBase SDK i nagłówka `Authorization` |
| utwórz | `packages/api-client/src/repositories/*.ts` | `pilgrimagesRepo`, `participantsRepo`, `contentRepo` (pieśni, modlitwy, plan, punkty, aktualności, dokumenty, kontakt), `authRepo`, `consentsRepo` |
| utwórz | `packages/api-client/src/auth/tokenStorage.ts` | odczyt/zapis/usunięcie tokenu w `localStorage` pod kluczem `ordynariat:auth` |
| utwórz | `packages/api-client/src/index.ts` | publiczne API paczki (repozytoria, `createApiClient`, `Result`) |

**Jak to zrobić (kroki):**
1. `http.ts`: każde żądanie dostaje `AbortController` z `setTimeout(() => controller.abort(), timeoutMs)`; przy `AbortError` zwróć `{ ok: false, error: { kind: 'timeout', retryable: true } }`.
2. Retry: maksymalnie 2 ponowienia, backoff 300 ms i 900 ms z losowym jitterem ±20%, WYŁĄCZNIE dla metod `GET/HEAD` oraz dla statusów `429`, `500`, `502`, `503`, `504` i błędów sieci. Żądania `POST/PATCH/DELETE` nie są ponawiane automatycznie — wyjątkiem jest kolejka offline z P-04, która używa klucza idempotencji.
3. Mapowanie odpowiedzi: `401` → `unauthorized` (i wywołanie `onUnauthorized` z F-08), `403` → `forbidden`, `404` → `server` z `status: 404`, `422/400` → `validation` z `details`, `timeout` → `timeout`, reszta → `server`/`unknown`. Warstwa danych NIGDY nie rzuca wyjątku do UI.
4. `client.ts`: utwórz instancję PocketBase SDK z `VITE_PB_URL`; jeśli zmienna jest pusta, zwróć klienta w trybie „tylko cache” i `AppError { kind: 'network', message: 'api.notConfigured' }` przy próbie sieci — naprawia to cichą awarię z audytu poz. 8.
5. Repozytoria: każda metoda zwraca `Promise<Result<T>>`, korzysta z mapperów z F-03 i (dla danych konfiguracyjnych) z cache z F-06. Sygnatury: `pilgrimagesRepo.list(): Promise<Result<Pilgrimage[]>>`, `pilgrimagesRepo.getById(id)`, `contentRepo.days(pilgrimageId)`, `contentRepo.events(pilgrimageId)`, `contentRepo.songs(pilgrimageId)`, `contentRepo.songBySlug(pilgrimageId, slug)`, `contentRepo.prayers(pilgrimageId)`, `contentRepo.mapPoints(pilgrimageId)`, `contentRepo.news(pilgrimageId)`, `contentRepo.documents(pilgrimageId)`, `contentRepo.contactPersons(pilgrimageId)`, `participantsRepo.create(input)`, `participantsRepo.getMine()`, `participantsRepo.update(id, patch)`, `participantsRepo.removeMine()`, `authRepo.requestOtp(email)`, `authRepo.verifyOtp({ otpId, code })`, `authRepo.refresh()`, `authRepo.logout()`, `consentsRepo.register(consent)`.
6. `tokenStorage.ts`: klucz `ordynariat:auth`, kształt `{ token: string; model: User; expiresAt: string }` walidowany zod przy odczycie; uszkodzony wpis jest kasowany, nie rzuca.
7. Nie dodawaj do paczki żadnej zależności od Vue — paczka jest czystym TypeScriptem.

**Kontrakt / interfejsy:**
- `createApiClient(config: { url: string; timeoutMs?: number; onUnauthorized?: () => void; tokenProvider?: () => string | null }): ApiClient`
- `Result<T>` i `AppError` z F-03 — bez zmian.
- `authRepo.requestOtp(email)` wywołuje endpoint `request-otp` PocketBase (ADR-0003 pkt 1) i zwraca `Result<{ otpId: string }>`; odpowiedź nie zawiera kodu ani informacji o istnieniu konta (ADR-0003 pkt 6).
- `authRepo.verifyOtp({ otpId, code })` wywołuje `auth-with-otp` i zwraca `Result<{ token: string; model: User; expiresAt: string }>`.
- Polityka: timeout 3000 ms, 2 ponowienia z backoffem dla żądań idempotentnych, brak wyjątków do UI, brak cache'owania odpowiedzi z danymi osobowymi (ADR-0005 pkt 2).

**Testy (obowiązkowe):**
- `packages/api-client/src/__tests__/http.spec.ts` (MSW): (a) żądanie trwające 3500 ms → `kind: 'timeout'` i dokładnie 3 wywołania sieci (1 + 2 ponowienia); (b) odpowiedź `500` → ponowienie i finalnie `server` z `retryable: true`; (c) `POST` z `500` → `server` bez ponowień (1 wywołanie).
- `packages/api-client/src/__tests__/authRepo.spec.ts`: `requestOtp` dla adresu istniejącego i nieistniejącego zwraca identyczny kształt `Result` (brak enumeracji po stronie klienta).
- Test negatywny: `VITE_PB_URL` pusty → `contentRepo.songs('x')` zwraca `ok: false, kind: 'network'` i nie rzuca wyjątku.
- Komenda: `npm run test -w @ordynariat/api-client`.

**Kryteria akceptacji:**
- [ ] W `apps/web/src` i `apps/admin/src` nie ma ani jednego wywołania `fetch(` ani `pb.collection(` (weryfikacja: `grep -rn "pb.collection|fetch(" apps/web/src apps/admin/src` → 0 trafień poza komentarzami).
- [ ] Każda metoda repozytorium ma test z co najmniej jednym przypadkiem błędu.
- [ ] `npm run typecheck` przechodzi; w paczce nie ma `any`.
- [ ] Brak zależności od Vue i Vuetify w `package.json` paczki.

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/api-client` → wklejony wynik z liczbą testów i pokryciem.
- Wklejony wydruk `grep -rn "fetch(" apps/web/src` (oczekiwane: brak trafień).
- Wklejony fragment `packages/api-client/src/http.ts` z polityką retry i limitem czasu.

**ADR:** wymaga nowego ADR-00XX: kontrakt warstwy danych (typ `Result`, zakaz wyjątków w UI, timeout 3 s, polityka retry i brak cache'owania danych osobowych) — decyzja dotyczy kontraktu między modułami (AGENTS.md §10.1).
**Ryzyka / uwagi:** Bez rozstrzygnięcia, co robić przy `401` w trakcie żądania w tle, UI może pokazać pusty ekran — obsługa `onUnauthorized` należy do F-08. Retry nie może dotyczyć `POST /zapis` (ryzyko duplikatu) — to zadanie P-04. Nie cache'uj odpowiedzi `participantsRepo` ani `authRepo` (ADR-0005 pkt 2, ADR-0010 pkt 6).

---

## F-05 — `packages/ui`: motyw Vuetify, tokeny CSS, komponenty wspólne

**Cel:** powstaje jedno źródło wyglądu dla obu aplikacji: motyw Vuetify (paleta Ordynariatu, Poppins, zerowy promień ustawiony zmienną SASS), plik tokenów CSS oraz komponenty wspólne (`AppShell`, `EmptyState`, `PilgrimageSwitcher`, `ParticipantStatusChip`, `ChordDiagram`).

**Kontekst:** prototyp trzyma cały system designu w jednym `legacy/pielgrzym-vue/src/style.css` (231 linii, 12 tokenów, jedna media query) i wymusza zerowy promień przez `* { border-radius: 0 !important }` (`style.css:16`). To „młot” na cały DOM, który przy Vuetify nadpisze każdy komponent (`docs/recon/01-frontend-audit.md`, dług techniczny poz. 14) — ADR-0004 pkt 2 zakazuje przenoszenia tej reguły i wymaga `$border-radius-root: 0px`. Dodatkowo: token `--error` nigdy nie jest zdefiniowany, więc wszędzie leci fallback `#ba1a1a` (`style.css:198`), a 7 twardych kolorów leży poza blokiem tokenów (`style.css:148,191,198`, `MapView.vue:59,97,110`, `ChordDiagram.vue:22`) — audyt poz. 13.

**Zależy od:** F-01

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `packages/ui/package.json` | `@ordynariat/ui`, `private`; `vue` i `vuetify` jako `peerDependencies` (ADR-0004 pkt 4) |
| utwórz | `packages/ui/src/styles/settings.scss` | `@use 'vuetify/settings' with ($border-radius-root: 0px);` |
| utwórz | `packages/ui/src/styles/tokens.css` | tokeny `--utd-*`: kolory, odstępy 4/8/16/24 px, `--utd-radius: 0` |
| utwórz | `packages/ui/src/theme.ts` | `ordynariatLight` i `ordynariatDark` + `defaults` komponentów (flat, rounded 0, brak cienia) |
| utwórz | `packages/ui/src/components/AppShell.vue` | układ: `v-app-bar`, `v-navigation-drawer`, `v-main`, `v-bottom-navigation`, slot na treść |
| utwórz | `packages/ui/src/components/EmptyState.vue` | stan pusty: ikona, tekst z `t()`, opcjonalna akcja |
| utwórz | `packages/ui/src/components/PilgrimageSwitcher.vue` | przełącznik kontekstu pielgrzymki + stały wskaźnik aktywnej pielgrzymki |
| utwórz | `packages/ui/src/components/ParticipantStatusChip.vue` | chip statusu zapisu (oczekujący, potwierdzony, anulowany, lista rezerwowa) |
| utwórz | `packages/ui/src/components/ChordDiagram.vue` | diagram chwytu (`svguitar` przez dynamiczny import), kolor z tokenu motywu |
| utwórz | `packages/ui/src/index.ts` | publiczne eksporty paczki |

**Jak to zrobić (kroki):**
1. Utwórz `settings.scss` z jedną linią `@use 'vuetify/settings' with ($border-radius-root: 0px);` i wskaż go w `vite.config.ts` obu aplikacji przez `vuetify({ styles: { configFile: '../../packages/ui/src/styles/settings.scss' } })`.
2. W `theme.ts` ustaw dla trybu jasnego: `primary: '#35444C'`, `secondary: '#1A1A00'`, `background: '#E6E6E6'`, `surface: '#FFFFFF'`, `on-surface: '#000000'`, `error: '#BA1A1A'`, `outline: '#73787B'`, `outline-variant: '#C3C7CA'`; dla trybu ciemnego przelicz te same sloty tak, aby kontrast tekstu do tła wynosił ≥ 4,5:1. Paleta pochodzi z `docs/reference/design-ordynariat-portal.md:11-14` i AGENTS.md §8.3 — NIE z mockupów Stitch, gdzie `primary` to `#1f2e35` (`docs/recon/02-stitch-design-spec.md` §2.7).
3. W `tokens.css` zdefiniuj `--utd-color-primary: #35444C`, `--utd-color-secondary: #1A1A00`, `--utd-color-background: #E6E6E6`, `--utd-color-text-primary: #000000`, `--utd-color-outline`, `--utd-color-outline-variant`, `--utd-color-error`, `--utd-space-1..6` (4/8/12/16/24/32 px), `--utd-radius: 0`; plik jest importowany raz w `main.ts`.
4. Skonfiguruj font Poppins w `$body-font-family` motywu i zestaw ikon na Material Symbols (nazwy ikon z prototypu pozostają bez zmian).
5. Przenieś `ChordDiagram.vue` z `legacy/pielgrzym-vue/src/components/ChordDiagram.vue` BEZ zmian funkcjonalnych (te same propsy, ten sam dynamiczny import `svguitar`, ten sam fallback z nazwą akordu), ale kolor pobierz z `useTheme().current.value.colors.primary` zamiast twardego `'#35444C'` z `ChordDiagram.vue:22`.
6. `AppShell.vue` przyjmuje propsy `titleKey: string`, `navItems: NavItem[]`, `showBottomNav: boolean` i emituje `@navigate`; pozycje menu pobiera z jednego źródła (koniec duplikatu `/modlitwa` vs `/duch` — audyt poz. 10).
7. Dodaj `packages/ui/src/styles/README.md` z zasadą: w komponentach nie ma kolorów heksadecymalnych ani wartości `px` dla promienia (AGENTS.md §8.3).

**Kontrakt / interfejsy:**
- `interface NavItem { readonly key: string; readonly titleKey: string; readonly icon: string; readonly to: string }`
- `ChordDiagram` props: `{ chord: string; size?: number }`; brak zależności od store'ów.
- `PilgrimageSwitcher` props: `{ pilgrimages: Pilgrimage[]; modelValue: string | null; variant: 'web' | 'admin' }`, emituje `update:modelValue` i `change`.
- `EmptyState` props: `{ icon: string; titleKey: string; descriptionKey?: string; actionKey?: string }`, emituje `action`.
- `ordynariatLight` / `ordynariatDark` to nazwy motywów używane przez `apps/web` i `apps/admin`.
- `--utd-radius: 0` jest jedynym źródłem promienia w CSS własnym; komponenty Vuetify biorą go z `$border-radius-root`.

**Testy (obowiązkowe):**
- `packages/ui/src/components/__tests__/EmptyState.spec.ts`: renderuje tytuł z `t()` (test z prawdziwym `pl.json`), emituje `action` po kliknięciu przycisku.
- `packages/ui/src/styles/__tests__/no-important-radius.spec.ts`: skanuje `packages/ui/src` i `apps/web/src` i failuje przy wystąpieniu `border-radius: 0 !important` (regresja audytu poz. 14).
- Test negatywny: `PilgrimageSwitcher` bez `modelValue` pokazuje etykietę „wybierz pielgrzymkę” i nie emituje `change` przed wyborem.
- Komenda: `npm run test -w @ordynariat/ui` oraz `npx playwright test tests/e2e/a11y.spec.ts` (kontrast, T-12).

**Kryteria akceptacji:**
- [ ] `grep -rn "#[0-9a-fA-F]\{3,8\}" apps/web/src packages/ui/src` zwraca wyłącznie plik tokenów i motyw.
- [ ] W repo nie występuje `border-radius: 0 !important` ani żadne `!important` dla promienia.
- [ ] Token `--utd-color-error` istnieje i jest używany przez stany błędów.
- [ ] `v-btn`, `v-card` i `v-chip` renderują się bez zaokrągleń w obu motywach (zrzut ekranu).

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/ui` → wklejony wynik.
- Dwa zrzuty ekranu tego samego ekranu (tryb jasny i ciemny) z widocznym ostrym promieniem 0 px i poprawnym kontrastem.
- Wklejony fragment `settings.scss` i `theme.ts`.

**ADR:** ADR-0004 (Vuetify 4, radius przez SASS, komponenty w `packages/ui`).
**Ryzyka / uwagi:** `border-radius: 0 !important` z `style.css:16` usuwa się DOPIERO po wizualnej weryfikacji nowego motywu — do tego czasu prototyp pozostaje nietknięty w `legacy/`. Nie używaj komponentów Vuetify Labs ani eksperymentalnych (ADR-0004, „Neutralne”).

---

## F-06 — Warstwa cache offline (IndexedDB) z wersją schematu, TTL i stanem błędu

**Cel:** dane konfiguracyjne pielgrzymki (plan, wydarzenia, pieśni, modlitwy, punkty mapy, kontakt, aktualności, dokumenty) trafiają do IndexedDB z wersją schematu, TTL i jawnym stanem `loading`/`stale`/`error`. Aplikacja renderuje z cache natychmiast, a sieć tylko odświeża w tle.

**Kontekst:** prototyp trzyma CAŁE tablice w `localStorage` (`legacy/pielgrzym-vue/src/stores/library.js:10,30-31,53,57`) bez wersjonowania schematu, bez TTL i bez ewakuacji; błędy zapisu są cicho połykane przez pusty `catch` (`library.js:19-25`), więc użytkownik traci ulubione i punkty bez żadnego komunikatu; przy wielu pielgrzymkach quota ~5 MB pęknie (`docs/recon/01-frontend-audit.md`, dług techniczny poz. 7). Audyt poz. 21: stany `v-if="!plan"` nigdy nie zachodzą, bo stan startuje z cache — czyli „Ładowanie…” to kod nieosiągalny, a realnego stanu błędu nie ma.

**Zależy od:** F-04

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `packages/api-client/src/cache/db.ts` | otwarcie bazy `ordynariat-cache` (magazyny `data`, `queue`, `meta`), wersjonowanie przez `CACHE_SCHEMA_VERSION` |
| utwórz | `packages/api-client/src/cache/entry.ts` | kształt wpisu `{ key, schemaVersion, savedAt, ttlMs, payload }` + walidacja zod przy odczycie |
| utwórz | `packages/api-client/src/cache/cachedRepository.ts` | `withCache(repoFn, { key, ttlMs, schema, pilgrimageScoped })` — odczyt z cache + odświeżenie w tle |
| utwórz | `packages/api-client/src/cache/cleanup.ts` | usuwanie wpisów wygasłych i wpisów z innym `schemaVersion`; `clearPilgrimage(id)` przy zmianie kontekstu |
| utwórz | `packages/api-client/src/cache/state.ts` | typ `CacheState = 'idle' | 'loading' | 'ready' | 'stale' | 'refreshing' | 'error'` |
| utwórz | `apps/web/src/shared/staleness.ts` | `formatStaleness(savedAt, now)` → „dane z HH:MM” (używane też przez P-07) |
| zmień | `apps/web/src/features/*/stores/*.ts` | store'y czytają z cache i wystawiają `state` + `lastUpdatedAt` zamiast `v-if="!dane"` |

**Jak to zrobić (kroki):**
1. Dodaj zależność `idb` (wskazana w ADR-0005 pkt 4) i otwórz bazę `ordynariat-cache` w wersji `CACHE_SCHEMA_VERSION` z trzema magazynami: `data` (`keyPath: 'key'`), `queue` (`keyPath: 'id'`), `meta`.
2. Klucz cache buduj jako `<nazwa>:<pilgrimageId>:<schemaVersion>` — dzięki temu zmiana pielgrzymki lub wersji schematu nie zwraca cudzych danych.
3. Każdy wpis zapisuj jako `{ key, schemaVersion, savedAt: new Date().toISOString(), ttlMs, payload }`. Przy odczycie: (a) `schemaVersion` musi się zgadzać, (b) `payload` przechodzi walidację zod — wpis niezgodny lub uszkodzony jest USUWANY i zwracany jako brak danych, a nie rzuca wyjątkiem.
4. TTL ustaw per obszar: plan i wydarzenia 6 h, pieśni i modlitwy 24 h, kontakt/aktualności/dokumenty 12 h, punkty mapy 7 dni. Stałe trzymaj w `packages/api-client/src/cache/ttl.ts`.
5. `withCache` zwraca dwie rzeczy: `read()` (natychmiast, z cache) i `revalidate()` (sieć w tle, aktualizuje cache i store). UI woła `read()` w `onMounted` i NIGDY nie pokazuje spinnera, jeśli cache ma dane (AGENTS.md §8.4).
6. Obsłuż błędy zapisu: `QuotaExceededError` i tryb prywatny ustawiają `state = 'error'` z komunikatem `cache.writeFailed`, a po przekroczeniu 80% szacowanej quota uruchamiana jest `cleanup()`. Zakaz pustego `catch` (naprawa audytu poz. 7).
7. Dodaj `meta` z `lastFullRefreshAt` per pielgrzymka — to źródło informacji „dane z HH:MM”.

**Kontrakt / interfejsy:**
- `withCache<T>(fn: () => Promise<Result<T>>, options: { key: string; ttlMs: number; schema: ZodType<T>; pilgrimageScoped?: boolean }): { read(): Promise<T | null>; revalidate(): Promise<Result<T>>; state: Ref<CacheState>; lastUpdatedAt: Ref<string | null> }`
- `CACHE_SCHEMA_VERSION = 1` (w `packages/shared/src/constants/limits.ts`); podniesienie wersji unieważnia cały cache bez migracji danych.
- `clearPilgrimage(pilgrimageId: string): Promise<void>` — wywoływane przy zmianie kontekstu (F-09) i przy wylogowaniu.
- `formatStaleness(savedAt: string | null, now: Date): string` — zwraca pusty string, gdy `savedAt` jest `null`.
- Dane osobowe (`participantsRepo`, `authRepo`, `consentsRepo`) NIE przechodzą przez `withCache` — ADR-0005 pkt 2, ADR-0010 pkt 6.

**Testy (obowiązkowe):**
- `packages/api-client/src/cache/__tests__/cachedRepository.spec.ts`: (a) drugie wywołanie `read()` zwraca dane z cache bez żadnego żądania sieciowego (MSW: 1 wywołanie sieci łącznie); (b) wpis z innym `schemaVersion` jest ignorowany i usuwany; (c) wygasły TTL zwraca dane ze stanem `stale` i uruchamia `revalidate()`.
- Test negatywny: `payload` z uszkodzoną strukturą (brak wymaganego pola) → `read()` zwraca `null`, wpis usunięty, brak wyjątku w konsoli.
- Test zmiany kontekstu: `clearPilgrimage('A')` usuwa wyłącznie wpisy pielgrzymki A; dane pielgrzymki B pozostają.
- Komenda: `npm run test -w @ordynariat/api-client -- cache`.

**Kryteria akceptacji:**
- [ ] Po pierwszym wejściu na `/plan` w trybie offline (devtools „Offline”) plan renderuje się z cache, a UI pokazuje stan `stale` i godzinę ostatniej aktualizacji.
- [ ] W `localStorage` nie ma już żadnej tablicy domenowej (pozostają wyłącznie klucze `ordynariat:auth`, `ordynariat:otp-pending`, `ordynariat:pilgrimage`, `ordynariat:prefs`).
- [ ] Błąd zapisu do IndexedDB jest widoczny w UI, nie połykany.
- [ ] `npm run test -w @ordynariat/api-client` przechodzi, w tym testy wersjonowania schematu.

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/api-client -- cache` → wklejony wynik.
- Zrzut ekranu zakładki Application → IndexedDB z widocznymi wpisami `ordynariat-cache/data` i polem `schemaVersion`.
- Zrzut ekranu planu w trybie offline z komunikatem „dane z HH:MM”.

**ADR:** ADR-0005 (offline-first, stale-while-revalidate, brak cache'owania danych osobowych).
**Ryzyka / uwagi:** Podniesienie `CACHE_SCHEMA_VERSION` kasuje cache użytkowników — to zamierzone i tańsze niż migracja danych w IndexedDB. Nie zapisuj w cache niczego, co zawiera dane osobowe, nawet w formie zaszyfrowanej.

---

## F-07 — Ekran logowania OTP: e-mail, kod, odliczanie, odtworzenie stanu po odświeżeniu

**Cel:** powstaje dwuetapowe logowanie bez hasła: ekran podania e-maila i ekran wpisania 6-cyfrowego kodu, z odliczaniem ponownej wysyłki, licznikiem ważności kodu i odtworzeniem stanu „kod wysłany” po odświeżeniu strony.

**Kontekst:** mockupy Stitch nie mają żadnego ekranu logowania ani formularza (`docs/recon/02-stitch-design-spec.md` §6.2: 0 formularzy w 12 plikach), więc ekran projektujemy od zera na komponentach Vuetify. Kontrakt przepływu jest sztywny w ADR-0003: kod ważny 15 minut, ponowne żądanie NIE unieważnia poprzedniego kodu, odpowiedź nie ujawnia istnienia konta, kod nigdy nie wraca w odpowiedzi API. Prototyp nie ma żadnego logowania, a „Wyloguj” z `legacy/pielgrzym-vue/src/components/Drawer.vue:22-24,34-44` kasuje wszystkie klucze `pielgrzym:*` i przeładowuje stronę (audyt poz. 19).

**Zależy od:** F-02, F-04, F-05

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/web/src/features/auth/views/LoginView.vue` | formularz e-maila z walidacją i stanem wysyłki |
| utwórz | `apps/web/src/features/auth/views/OtpCodeView.vue` | 6 pól kodu, licznik ważności, ponowna wysyłka, obsługa błędów |
| utwórz | `apps/web/src/features/auth/components/OtpCodeInput.vue` | wejście kodu: 6 cyfr, wklejanie całego kodu, `inputmode="numeric"`, `autocomplete="one-time-code"` |
| utwórz | `apps/web/src/features/auth/components/ResendCooldown.vue` | przycisk „Wyślij ponownie” z odliczaniem 60 s |
| utwórz | `apps/web/src/features/auth/stores/authFlow.ts` | stan przepływu: `email`, `otpId`, `sentAt`, `expiresAt`, `resendAvailableAt`, `attemptsLeft` |
| utwórz | `apps/web/src/features/auth/persistence/otpPending.ts` | zapis i odczyt klucza `ordynariat:otp-pending` (walidacja zod) |
| utwórz | `apps/web/src/features/auth/composables/useCountdown.ts` | odliczanie oparte na wstrzykiwanym zegarze (`now()`), nie na `setInterval` z realnym czasem |
| zmień | `apps/web/src/locales/pl.json` | klucze `auth.*` (`auth.emailLabel`, `auth.codeSent`, `auth.resendIn`, `auth.codeExpired`, `auth.tooManyAttempts`, `auth.checkSpam`) |

**Jak to zrobić (kroki):**
1. `LoginView`: pole e-mail (`v-text-field`, `type="email"`, `autocomplete="email"`, `data-testid="login-email-input"`) + przycisk `data-testid="login-submit"`. Walidacja lokalna schematem `emailSchema` z F-03. Po sukcesie `authRepo.requestOtp(email)`: zapisz stan do `ordynariat:otp-pending` i przejdź na `/logowanie/kod`.
2. `OtpCodeView` w `onMounted` czyta `ordynariat:otp-pending`: brak wpisu lub `expiresAt` w przeszłości → przekierowanie na `/logowanie` z komunikatem `auth.codeExpired`. Wpis prawidłowy → odtwórz odliczanie ponownej wysyłki i licznik ważności kodu. To realizuje wymóg ADR-0003 pkt 3 (stan „kod wysłany” przeżywa zamknięcie i ponowne otwarcie aplikacji).
3. `ResendCooldown`: przycisk nieaktywny z etykietą `auth.resendIn {seconds}` do momentu `resendAvailableAt`; po kliknięciu woła `requestOtp` ponownie, nadpisuje `otpId` i `resendAvailableAt`, ale NIE kasuje poprzedniego kodu po stronie serwera (ADR-0003 pkt 3). Nie używaj `location.reload()`.
4. `OtpCodeInput`: 6 pól, po wpisaniu 6. cyfry automatyczna weryfikacja; wklejenie z e-maila działa (zdarzenie `paste`); `data-testid="otp-code-input"`. Błędny kod → komunikat inline, pole wyczyszczone, fokus wraca na pierwsze pole.
5. Przy `auth.attemptsLeft <= 1` pokaż ostrzeżenie `auth.lastAttempt`; po wyczerpaniu prób serwer unieważnia kod — UI pokazuje `auth.tooManyAttempts` z przyciskiem „Wyślij nowy kod”.
6. Sukces: `authRepo.verifyOtp({ otpId, code })` → przekazanie tokenu do store'a sesji (F-08) → usuń `ordynariat:otp-pending` → przekierowanie na `route.query.redirect ?? '/plan'`.
7. Na obu ekranach umieść informację `auth.checkSpam` („Sprawdź folder spam”) — ADR-0003, konsekwencje negatywne.

**Kontrakt / interfejsy:**
- Klucz `ordynariat:otp-pending`: `{ email: string; otpId: string; sentAt: string; expiresAt: string; resendAvailableAt: string }` (daty ISO 8601 UTC, walidowane zod przy odczycie).
- `useCountdown(targetIso: string, now?: () => Date): { secondsLeft: Ref<number>; isExpired: ComputedRef<boolean> }` — zegar wstrzykiwany, żeby testy nie czekały realnie (AGENTS.md §9.3).
- `authFlowStore`: `state: { email, otpId, sentAt, expiresAt, resendAvailableAt, attemptsLeft }`, akcje `beginOtp(email)`, `resendOtp()`, `reset()`.
- Endpointy: `request-otp` i `auth-with-otp` PocketBase (ADR-0003 pkt 1) — wyłącznie przez `authRepo` z F-04.
- `data-testid`: `login-email-input`, `login-submit`, `otp-code-input`, `otp-submit`, `otp-resend`, `otp-expired`.

**Testy (obowiązkowe):**
- `apps/web/src/features/auth/__tests__/otpFlow.spec.ts` (MSW + fałszywy zegar): (a) po wysłaniu kodu ponowne zamontowanie `OtpCodeView` odtwarza odliczanie i nie woła `request-otp` ponownie; (b) `resendAvailableAt` w przeszłości → przycisk aktywny, kliknięcie wysyła ponownie i NIE czyści `otpId` z poprzedniego kodu; (c) kod wygasły (`expiresAt` -1 s) → przekierowanie na `/logowanie`.
- Test negatywny: nieprawidłowy e-mail nie wysyła żądania (0 wywołań MSW) i pokazuje `validation.email`; 5 błędnych kodów → `auth.tooManyAttempts` i brak szóstego żądania weryfikacji.
- Komenda: `npm run test -w @ordynariat/web -- auth`.

**Kryteria akceptacji:**
- [ ] Po wysłaniu kodu odświeżenie strony `/logowanie/kod` nie gubi stanu i nie pozwala wysłać kodu przed upływem 60 s.
- [ ] W odpowiedzi `request-otp` ani w DOM nie ma kodu OTP; w `localStorage` nie ma kodu (tylko `otpId`).
- [ ] Pole kodu ma `autocomplete="one-time-code"` i `inputmode="numeric"` (klawiatura numeryczna na telefonie).
- [ ] Komunikaty błędów są po polsku, bez żargonu technicznego („Nie udało się wysłać kodu. Spróbuj ponownie za chwilę.”).

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/web -- auth` → wklejony wynik z liczbą testów.
- Zrzut ekranu obu ekranów (e-mail i kod) na szerokości 360 px.
- Wklejony wpis `ordynariat:otp-pending` z devtools (z zamaskowanym adresem e-mail).

**ADR:** ADR-0003 (kontrakt OTP: 15 min, ponowna wysyłka nie unieważnia kodu, brak enumeracji, brak kodu w odpowiedzi), ADR-0004 (komponenty Vuetify), ADR-0008 (wszystkie teksty z `pl.json`).
**Ryzyka / uwagi:** Nie dodawaj hasła ani ekranu rejestracji — AGENTS.md §1. Limity po stronie serwera są zadaniem R-08; UI tylko odzwierciedla odliczanie i komunikaty. Nie używaj `setTimeout` do liczenia ważności kodu po stronie klienta jako źródła prawdy — decyduje `expiresAt` z serwera.

---

## F-08 — Sesja: token, odświeżanie, wylogowanie, wygaśnięcie, obsługa 401

**Cel:** powstaje store sesji, który trzyma token PocketBase w `localStorage`, odświeża go przy starcie aplikacji, obsługuje wygaśnięcie, przekierowuje na logowanie i poprawnie rozłącza `onUnauthorized` z warstwy danych.

**Kontekst:** prototyp nie ma sesji ani użytkownika — „Wyloguj” w `legacy/pielgrzym-vue/src/components/Drawer.vue:22-24,34-44` kasuje wszystkie klucze `pielgrzym:*` (razem z motywem, dużym tekstem i ulubionymi), robi `router.push('/plan')` i `location.reload()`; stan Pinia kasuje się dopiero przez przeładowanie (audyt poz. 19). ADR-0003 pkt 4 i 10 ustalają: token sesji 30 dni, przechowywany w `localStorage`, odświeżany przy starcie; wylogowanie unieważnia token po stronie klienta.

**Zależy od:** F-04, F-07

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/web/src/features/auth/stores/session.ts` | store sesji: użytkownik, token, `expiresAt`, status, akcje |
| utwórz | `apps/web/src/features/auth/composables/useSession.ts` | `isAuthenticated`, `isAdmin`, `currentUser` dla komponentów |
| utwórz | `apps/web/src/app/plugins/sessionLifecycle.ts` | odświeżenie sesji przy starcie + podpięcie `onUnauthorized` do klienta z F-04 |
| utwórz | `apps/web/src/features/auth/components/LogoutButton.vue` | wylogowanie bez przeładowania strony, z potwierdzeniem |
| zmień | `packages/api-client/src/client.ts` | wywołanie `onUnauthorized` przy 401 (kontrakt z F-04) |

**Jak to zrobić (kroki):**
1. `session.ts`: stan `{ user: User | null; token: string | null; expiresAt: string | null; status: 'anonymous' | 'restoring' | 'authenticated' }`; gettery `isAuthenticated` (status + `expiresAt` > teraz) i `isAdmin` (`user.role === 'admin'`).
2. Akcje: `restore()` (odczyt `ordynariat:auth`, walidacja zod, przy tokenie blisko wygaśnięcia woła `authRepo.refresh()`), `signIn(payload)` (zapis do `localStorage`), `signOut()` (`authRepo.logout()`, usunięcie `ordynariat:auth` i `ordynariat:pilgrimage`, wyczyszczenie store'ów feature przez `$reset()`), `handleUnauthorized()` (`signOut()` + przekierowanie na `/logowanie?redirect=<bieżąca ścieżka>`).
3. `sessionLifecycle.ts` montuje `onUnauthorized` w kliencie API. Wywołanie jest idempotentne: jeśli przekierowanie już trwa, kolejne `401` nie powodują pętli (flaga `redirecting`).
4. `signOut()` NIE kasuje `ordynariat:prefs` — motyw, rozmiar tekstu i język przeżywają wylogowanie. To świadoma naprawa audytu poz. 19 i wymaga testu regresyjnego.
5. Wylogowanie nie przeładowuje strony (bez `location.reload()`): store'y feature są resetowane, cache danych pielgrzymki czyszczony (`clearPilgrimage` z F-06), router przechodzi na `/logowanie`.
6. Przy starcie aplikacji pokaż stan `restoring` jako skeleton powłoki, a nie pusty ekran — użytkownik nie ma zobaczyć mignięcia ekranu logowania, jeśli sesja jest ważna.
7. `restore()` wykonuje się PRZED pierwszym `router.isReady()`, żeby guard z F-02 nie przekierował zalogowanego użytkownika na `/logowanie`.

**Kontrakt / interfejsy:**
- Klucz `ordynariat:auth`: `{ token: string; model: User; expiresAt: string }`; `User` = `{ id, email, role: 'user' | 'admin', name?: string }`.
- `useSessionStore()`: `status`, `user`, `token`, `expiresAt`, `isAuthenticated`, `isAdmin`, `restore()`, `signIn(payload: { token: string; model: User; expiresAt: string })`, `signOut(reason?: 'user' | 'expired' | 'unauthorized')`, `handleUnauthorized()`.
- `useSession()` (composable): `{ isAuthenticated, isAdmin, currentUser, signOut }`.
- `handleUnauthorized()` wywoływane dokładnie raz na serię `401` i zawsze kończy się przekierowaniem na `/logowanie` z parametrem `redirect`.

**Testy (obowiązkowe):**
- `apps/web/src/features/auth/__tests__/session.spec.ts`: (a) `restore()` z ważnym tokenem ustawia `authenticated` i nie woła `refresh()`; (b) token wygasły → `anonymous`, wpis usunięty; (c) `refresh()` zwracający `401` → `anonymous` i brak wyjątku.
- Test regresyjny (audyt poz. 19): `signOut()` usuwa `ordynariat:auth` i `ordynariat:pilgrimage`, ale `ordynariat:prefs` pozostaje bez zmian (asercja na `localStorage`).
- Test negatywny: trzy odpowiedzi `401` z rzędu → dokładnie jedno wywołanie `router.push('/logowanie')` (brak pętli przekierowań).
- Komenda: `npm run test -w @ordynariat/web -- session`.

**Kryteria akceptacji:**
- [ ] Po zamknięciu i ponownym otwarciu przeglądarki użytkownik pozostaje zalogowany (sesja 30 dni, ADR-0003 pkt 4).
- [ ] Wylogowanie nie przeładowuje strony i nie kasuje preferencji (motyw, duży tekst, język).
- [ ] `401` z żądania w tle kończy się przekierowaniem na logowanie z zachowaniem adresu powrotu.
- [ ] W `localStorage` nie ma tokenu pod żadnym innym kluczem niż `ordynariat:auth`.

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/web -- session` → wklejony wynik.
- Wklejony zrzut `localStorage` przed i po wylogowaniu (`ordynariat:prefs` obecny w obu).
- Nagranie lub zrzut ekranu: wygaśnięcie tokenu → automatyczne przekierowanie na `/logowanie?redirect=/zapis`.

**ADR:** ADR-0003 (token w `localStorage`, czas życia 30 dni, odświeżanie przy starcie).
**Ryzyka / uwagi:** `signOut()` musi czyścić stan Pinia, inaczej po ponownym zalogowaniu innego użytkownika zobaczy on dane poprzedniego. Token w `localStorage` jest dostępny dla XSS — mitygacja: F-21 (brak `v-html`), R-06 (CSP) i R-07.

---

## F-09 — Wybór pielgrzymki (multi-pilgrimage) i widoczny kontekst w UI

**Cel:** użytkownik zapisany na kilka pielgrzymek wybiera aktywną pielgrzymkę, aplikacja pamięta wybór, pokazuje kontekst w każdej chwili, a przełączenie nie gubi stanu ani nie wymaga przeładowania strony.

**Kontekst:** mockupy Stitch są zaszyte na jedną pielgrzymkę („Dzień 1: 15 Sierpnia”, „Warszawa - Otwock”) i nie mają żadnego selektora (`docs/recon/02-stitch-design-spec.md` §6.2). ADR-0007 pkt 8 rozstrzyga, że identyfikator pielgrzymki NIE jest segmentem ścieżki — kontekst żyje w store i `localStorage`. AGENTS.md §1 wymienia widoczny kontekst pielgrzymki jako wymaganie bezpieczeństwa: „żeby nikt nie edytował danych niewłaściwej pielgrzymki”.

**Zależy od:** F-06, F-08

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/web/src/features/pilgrimage/stores/pilgrimageContext.ts` | lista dostępnych pielgrzymek, aktywna pielgrzymka, wybór, czyszczenie |
| utwórz | `apps/web/src/features/pilgrimage/components/PilgrimagePickerDialog.vue` | dialog wyboru pokazywany, gdy brak kontekstu |
| utwórz | `apps/web/src/features/pilgrimage/composables/usePilgrimageContext.ts` | `activePilgrimage`, `hasContext`, `switchTo(id)` dla widoków |
| utwórz | `apps/web/src/features/pilgrimage/persistence/selectedPilgrimage.ts` | zapis i odczyt klucza `ordynariat:pilgrimage` (walidacja zod) |
| zmień | `packages/ui/src/components/PilgrimageSwitcher.vue` | wariant „web”: pokazuje nazwę aktywnej pielgrzymki w `v-app-bar` i otwiera `PilgrimagePickerDialog` |

**Jak to zrobić (kroki):**
1. `pilgrimageContextStore`: stan `{ available: Pilgrimage[]; activeId: string | null; status: 'idle' | 'loading' | 'ready' | 'error' }`; akcje `load()` (`pilgrimagesRepo.list()`), `select(id)`, `clear()`.
2. Po zalogowaniu: jeśli `available.length === 1`, wybierz automatycznie i NIE pokazuj dialogu. Jeśli więcej niż jedna i brak zapisanego wyboru — pokaż `PilgrimagePickerDialog` jako modal blokujący (`persistent`), zanim użytkownik wejdzie na trasę wymagającą kontekstu. Jeśli zapisany `activeId` nie istnieje na liście (pielgrzymka usunięta) — wyczyść i pokaż dialog ponownie.
3. Zapis wyboru: klucz `ordynariat:pilgrimage` o kształcie `{ id: string; name: string; selectedAt: string }`. Zapis zostaje na urządzeniu — nie synchronizujemy go z serwerem.
4. `switchTo(id)`: (a) jeśli w store formularza zapisu istnieje szkic (`dirty`), pokaż potwierdzenie `pilgrimage.switchConfirm`; (b) wyczyść cache poprzedniej pielgrzymki przez `clearPilgrimage(staraId)` (F-06); (c) zresetuj store'y feature (`$reset()`) i ustaw nowy `activeId`; (d) NIE przeładowuj strony (koniec ze wzorcem `location.reload()` z `Drawer.vue:34-44`).
5. Kontekst jest widoczny stale: nazwa aktywnej pielgrzymki w `v-app-bar` (mobile: pod tytułem) oraz w nagłówku `v-navigation-drawer`. Na ekranach z danymi wrażliwymi (`/zapis`, `/moje-konto`) nazwa pielgrzymki występuje w nagłówku sekcji.
6. Gdy brak kontekstu na trasie wymagającej pielgrzymki, pokaż `EmptyState` z akcją „Wybierz pielgrzymkę” zamiast pustego ekranu.

**Kontrakt / interfejsy:**
- `usePilgrimageContext()` → `{ activePilgrimage: ComputedRef<Pilgrimage | null>; hasContext: ComputedRef<boolean>; available: ComputedRef<Pilgrimage[]>; load(): Promise<Result<Pilgrimage[]>>; switchTo(id: string): Promise<Result<void>>; clear(): void }`
- `PilgrimageSwitcher` props: `{ pilgrimages: Pilgrimage[]; modelValue: string | null; variant: 'web' | 'admin' }`, emituje `update:modelValue` i `change`.
- Klucz `ordynariat:pilgrimage`: `{ id: string; name: string; selectedAt: string }`.
- Wszystkie repozytoria z F-04 przyjmują `pilgrimageId` jako pierwszy argument — brak pielgrzymki = brak zapytania (guard z F-02).
- `data-testid`: `pilgrimage-switcher`, `pilgrimage-picker`, `pilgrimage-option-<id>`, `pilgrimage-context-label`.

**Testy (obowiązkowe):**
- `apps/web/src/features/pilgrimage/__tests__/context.spec.ts`: (a) jedna dostępna pielgrzymka → wybór automatyczny, brak dialogu; (b) wybór zapisany w `localStorage` jest odtwarzany po ponownym montażu; (c) `activeId` wskazujący nieistniejącą pielgrzymkę → kontekst wyczyszczony i dialog pokazany.
- Test negatywny: `switchTo('B')` przy szkicu formularza zapisu → brak zmiany kontekstu przed potwierdzeniem; po potwierdzeniu szkic jest odrzucany, a cache pielgrzymki `A` usunięty.
- Komenda: `npm run test -w @ordynariat/web -- pilgrimage`.

**Kryteria akceptacji:**
- [ ] Nazwa aktywnej pielgrzymki jest widoczna na każdym ekranie wymagającym kontekstu (zrzuty ekranu dla `/plan` i `/zapis`).
- [ ] Przełączenie pielgrzymki nie powoduje przeładowania strony i nie pokazuje danych poprzedniej pielgrzymki (test z cache).
- [ ] Użytkownik z jedną pielgrzymką nie widzi żadnego dialogu wyboru.
- [ ] Wybór przeżywa zamknięcie przeglądarki.

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/web -- pilgrimage` → wklejony wynik.
- Zrzut ekranu `PilgrimagePickerDialog` i paska z nazwą aktywnej pielgrzymki.
- Wklejony wpis `ordynariat:pilgrimage` z devtools.

**ADR:** ADR-0007 pkt 8 (kontekst pielgrzymki poza ścieżką, w store i `localStorage`).
**Ryzyka / uwagi:** Dodanie trasy `/p/:id/...` byłoby odstępstwem od ADR-0007 i wymaga nowego ADR-a. Nie trzymaj kontekstu pielgrzymki w zmiennej modułowej — tylko w store Pinia, inaczej dwa równoległe widoki pokażą różne dane.

---

## F-10 — Formularz zapisu na pielgrzymkę z walidacją i zgodami RODO

**Cel:** powstaje formularz zapisu pielgrzyma: pola uczestnika, walidacja zod, dwa niezależne checkboxy zgód (w tym osobny na dane o zdrowiu), obsługa błędów serwera i zapis szkicu, gdy nie ma sieci.

**Kontekst:** mockupy Stitch nie mają ani jednego formularza (`docs/recon/02-stitch-design-spec.md` §6.2: 0 `<form>`, 0 `<select>` w 12 plikach), więc formularz projektujemy od zera. Prototyp nie ma żadnego zapisu na pielgrzymkę — „Profil Pielgrzyma” to fikcyjny „Jan Pielgrzym” z `legacy/pielgrzym-vue/src/views/InfoView.vue:7` (audyt poz. 11). Zakres pól jest ograniczony zasadą minimalizacji z ADR-0010 pkt 2, a zgody muszą być rejestrowane z wersją treści i datą (ADR-0010 pkt 3).

**Zależy od:** F-03, F-09

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/web/src/features/registration/views/RegistrationView.vue` | formularz zapisu (sekcje: dane, kontakt, zdrowie, zgody) |
| utwórz | `apps/web/src/features/registration/components/ConsentCheckboxes.vue` | checkbox zgody + OSOBNY checkbox danych o zdrowiu (art. 9) |
| utwórz | `apps/web/src/features/registration/components/RegistrationSummary.vue` | podsumowanie przed wysłaniem (przegląd danych) |
| utwórz | `apps/web/src/features/registration/stores/registration.ts` | stan formularza, `dirty`, `submitStatus`, mapowanie błędów serwera |
| utwórz | `apps/web/src/features/registration/composables/useRegistrationSubmit.ts` | wysyłka online i zapis szkicu offline |
| utwórz | `apps/web/src/features/registration/persistence/draft.ts` | szkic w IndexedDB (magazyn `drafts`), bez danych wrażliwych w `localStorage` |
| utwórz | `packages/shared/src/schemas/forms/registrationFormSchema.ts` | schemat zod formularza (patrz F-03) |
| zmień | `apps/web/src/locales/pl.json` | klucze `registration.*` i `consent.*` |

**Jak to zrobić (kroki):**
1. Zbuduj formularz na `v-form` z polami: `firstName` (wymagane), `lastName` (wymagane), `email` (wymagane, wstępnie wypełnione z sesji, bez możliwości zmiany na cudzy bez ostrzeżenia), `phone` (wymagane, walidacja polskiego numeru), `birthDate` (wymagane, `type="date"`), `shirtSize` (opcjonalne, lista rozwijana), `healthNotes` (opcjonalne, `v-textarea`, `autocomplete="off"`), `emergencyContact.name` i `emergencyContact.phone` (wymagane).
2. Walidacja: schemat `registrationFormSchema` z F-03 przez `v-form` + `rules`; komunikaty wyłącznie z `pl.json` (`validation.*`), bez zdań wpisanych w komponent.
3. Zgody: (a) checkbox `consentProcessing` — treść klauzuli informacyjnej z `consentTexts.ts` (R-02) z linkiem do pełnej treści, (b) OSOBNY checkbox `consentHealthData` — widoczny i wymagany WYŁĄCZNIE, gdy pielgrzymka zbiera dane o zdrowiu (flaga z konfiguracji pielgrzymki), domyślnie niezaznaczony (ADR-0010 pkt 3). Brak zaznaczonej zgody blokuje wysłanie i pokazuje błąd przy checkboxie.
4. Wyślij przez `participantsRepo.create(input)`. Sukces → ekran potwierdzenia z numerem zgłoszenia i informacją o dalszych krokach; `submitStatus = 'sent'`.
5. Mapowanie błędów serwera na pola: `422` z `details` → błąd przy konkretnym polu; `409` → komunikat `registration.alreadyRegistered` z linkiem do „Moje konto”; `403` → `registration.closed` (zapisy zamknięte); `timeout`/`network` → patrz krok 6.
6. Brak sieci: zapisz szkic w IndexedDB (`drafts`) i pokaż komunikat `registration.draftSavedOffline` („Zapisaliśmy Twoje dane na tym urządzeniu. Wyślemy je, gdy odzyskasz internet.”). Automatyczna kolejka z idempotencją jest zadaniem P-04 — tutaj NIE ma ponawiania w tle.
7. Nie zapisuj danych o zdrowiu w `localStorage` ani w logach; szkic w IndexedDB jest usuwany po udanej wysyłce i po wylogowaniu.

**Kontrakt / interfejsy:**
- `registrationFormSchema` (F-03): `{ firstName, lastName, email, phone, birthDate, shirtSize?, healthNotes?, emergencyContact: { name, phone }, consentProcessing: true, consentHealthData?: true }`; `consentHealthData` jest wymagane warunkowo przez `superRefine` zależny od `requiresHealthConsent`.
- `useRegistrationSubmit()` → `{ submit(form): Promise<Result<{ participantId: string }>>; saveDraft(form): Promise<void>; loadDraft(): Promise<RegistrationForm | null>; clearDraft(): Promise<void>; status: Ref<'idle' | 'validating' | 'sending' | 'sent' | 'offlineDraft' | 'error'> }`
- `participantsRepo.create(input)` z F-04 (`Result<{ participantId: string }>`).
- `data-testid`: `registration-form`, `registration-first-name`, `registration-health-notes`, `registration-consent-processing`, `registration-consent-health`, `registration-submit`, `registration-summary`.

**Testy (obowiązkowe):**
- `apps/web/src/features/registration/__tests__/registrationForm.spec.ts`: (a) poprawny formularz wysyła dokładnie jedno żądanie i pokazuje potwierdzenie; (b) brak `consentProcessing` → przycisk nieaktywny i komunikat przy zgodzie, 0 żądań; (c) pielgrzymka wymagająca danych o zdrowiu + brak `consentHealthData` → 0 żądań i błąd przy właściwym checkboxie.
- Test negatywny: odpowiedź `409` → komunikat `registration.alreadyRegistered`, formularz NIE jest czyszczony, dane użytkownika pozostają w polach.
- Test offline: `navigator.onLine = false` (MSW nie odpowiada) → szkic w IndexedDB, status `offlineDraft`, brak żądania sieciowego.
- Komenda: `npm run test -w @ordynariat/web -- registration`.

**Kryteria akceptacji:**
- [ ] Formularz przechodzi pełną ścieżkę na telefonie 360 px bez poziomego przewijania (zrzut ekranu).
- [ ] Checkbox danych o zdrowiu jest domyślnie niezaznaczony i wymagany tylko wtedy, gdy pielgrzymka tego wymaga.
- [ ] Dane o zdrowiu nie występują w `localStorage`, w URL ani w logach konsoli.
- [ ] Po zapisie użytkownik widzi status swojego zgłoszenia w „Moje konto” (F-11).

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/web -- registration` → wklejony wynik z liczbą testów.
- Zrzuty ekranu: formularz, podsumowanie, potwierdzenie, komunikat o szkicu offline.
- Wklejony fragment mapowania błędów serwera (`422`/`409`/`403`).

**ADR:** ADR-0010 (minimalizacja danych, zgody z wersją, dane o zdrowiu jako art. 9), ADR-0005 pkt 4 (zapis offline), ADR-0008 (teksty z `pl.json`), ADR-0099 (bez rejestru zgód w panelu).
**Ryzyka / uwagi:** Zapis zgód po stronie serwera (pola `participants` z `consent_at` i `consent_version`, bez osobnej kolekcji `consents`) należy do R-02 — bez tego zadania formularz nie może być uznany za zgodny z RODO. Panel organizatora pokazuje tylko datę przyjęcia zgód; rejestr zgód usunięto (ADR-0099). Automatyczne ponawianie wysyłki wymaga klucza idempotencji z P-04.

---

## F-11 — „Moje konto”: podgląd, edycja, eksport danych, usunięcie konta

**Cel:** pielgrzym widzi swoje dane i status zapisu, może je poprawić, wyeksportować do pliku i usunąć konto — czyli realizuje prawa z art. 15, 16, 17 i 20 RODO bez kontaktu z organizatorem.

**Kontekst:** dziś „Profil Pielgrzyma” to statyczny placeholder z fikcyjnym „Jan Pielgrzym” (`legacy/pielgrzym-vue/src/views/InfoView.vue:7`) i jedną trasą `/profil` obsługiwaną razem z trzema innymi (audyt poz. 11 i mapa migracji: `InfoView.vue` → `features/info/` + `features/settings/`). ADR-0010 pkt 5 wymaga podglądu, edycji, eksportu (JSON/PDF) i twardego usunięcia konta z zachowaniem anonimowych statystyk.

**Zależy od:** F-08, F-10

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/web/src/features/account/views/MyAccountView.vue` | sekcje: dane, status zapisu, zgody, eksport, usunięcie konta |
| utwórz | `apps/web/src/features/account/components/ParticipantDataForm.vue` | edycja pól, które użytkownik może zmieniać |
| utwórz | `apps/web/src/features/account/components/DataExportButton.vue` | eksport danych do pliku JSON |
| utwórz | `apps/web/src/features/account/components/DeleteAccountDialog.vue` | potwierdzenie usunięcia z przepisaniem słowa `USUWAM` |
| utwórz | `apps/web/src/features/account/stores/account.ts` | stan rekordu uczestnika i operacji na koncie |
| utwórz | `apps/web/src/features/account/api/accountRepo.ts` | `getMine`, `updateMine`, `exportMine`, `deleteMine` (cienka warstwa nad `participantsRepo`) |

**Jak to zrobić (kroki):**
1. `MyAccountView` pobiera rekord przez `participantsRepo.getMine()` (bez cache — dane osobowe, ADR-0005 pkt 2) i pokazuje: pielgrzymkę, status zapisu (`ParticipantStatusChip` z F-05), dane kontaktowe, listę zgód z datą i wersją treści.
2. Edycja: dozwolone pola to `phone`, `shirtSize`, `healthNotes` i `emergencyContact`; `firstName`, `lastName`, `birthDate` i `email` są tylko do odczytu z informacją „zmianę zgłoś organizatorowi” (zmiana e-maila to operacja administracyjna — ADR-0003, konsekwencje).
3. Zapis zmian: `participantsRepo.update(id, patch)` z `participantEditSchema`; po sukcesie pokaż `account.saved` (`v-snackbar`), a przy błędzie walidacji wskaż pole.
4. Eksport: `exportMine()` pobiera z API komplet danych użytkownika (rekord uczestnika + zgody + metadane) i zapisuje plik `ordynariat-moje-dane-YYYY-MM-DD.json` (`Blob` + `URL.createObjectURL`, bez nowej zależności). W pliku nie umieszczaj identyfikatorów technicznych innych osób ani tokenów.
5. Usunięcie konta: dialog z ostrzeżeniem o nieodwracalności i przepisaniem słowa `USUWAM`; po potwierdzeniu `deleteMine(reason)` kasuje rekord uczestnika, zgody i konto użytkownika, zachowując wyłącznie anonimowe statystyki (ADR-0010 pkt 5). Po sukcesie: `signOut('user')` i ekran `account.deleted`.
6. Jeżeli rekord uczestnika nie istnieje (użytkownik bez zapisu), pokaż `EmptyState` z akcją „Zapisz się na pielgrzymkę” prowadzącą do `/zapis`.
7. Wszystkie żądania obsługuj przez `Result` — brak wyjątków w komponencie (AGENTS.md §6).

**Kontrakt / interfejsy:**
- `accountRepo.getMine(): Promise<Result<Participant>>`, `updateMine(patch: ParticipantEdit): Promise<Result<Participant>>`, `exportMine(): Promise<Result<Blob>>`, `deleteMine(reason: string): Promise<Result<void>>`.
- `ParticipantEdit` = `{ phone?: string; shirtSize?: string | null; healthNotes?: string | null; emergencyContact?: { name: string; phone: string } }`.
- Eksport wymaga endpointu po stronie API (`GET /api/ordynariat/me/export`) — realizacja w E1; bez niego `exportMine()` składa plik z danych już pobranych.
- `data-testid`: `account-status`, `account-edit-form`, `account-export`, `account-delete`, `account-delete-confirm`.

**Testy (obowiązkowe):**
- `apps/web/src/features/account/__tests__/account.spec.ts`: (a) rekord z API renderuje status i listę zgód z datami; (b) edycja telefonu wysyła `PATCH` tylko ze zmienionym polem; (c) kliknięcie eksportu tworzy plik JSON zawierający wyłącznie dane bieżącego użytkownika.
- Test negatywny: przycisk usunięcia konta jest nieaktywny, dopóki użytkownik nie przepisze `USUWAM`; anulowanie dialogu nie wysyła żadnego żądania.
- Test bezpieczeństwa: odpowiedź API zawierająca rekord innego uczestnika jest odrzucana przez walidację (`ok: false`), a UI nie pokazuje cudzych danych.
- Komenda: `npm run test -w @ordynariat/web -- account`.

**Kryteria akceptacji:**
- [ ] Użytkownik widzi swoje dane, status zapisu i wersje zaakceptowanych zgód.
- [ ] Eksport tworzy plik JSON z danymi wyłącznie bieżącego użytkownika.
- [ ] Usunięcie konta wymaga potwierdzenia i kończy się wylogowaniem oraz komunikatem o realizacji prawa do usunięcia.
- [ ] Żadne dane konta nie są zapisywane w cache offline.

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/web -- account` → wklejony wynik.
- Zrzuty ekranu: widok konta, dialog usunięcia, komunikat po usunięciu.
- Wklejona struktura wyeksportowanego pliku JSON (z danymi fikcyjnymi z `example.com`).

**ADR:** ADR-0010 pkt 5 (prawa użytkownika realizowane w UI), ADR-0003 (brak zmiany e-maila przez użytkownika), ADR-0005 pkt 2 (dane osobowe poza cache).
**Ryzyka / uwagi:** Eksport PDF wymaga nowej zależności — do czasu ADR-a dostarczamy JSON (wymaga nowego ADR-00XX: biblioteka do generowania PDF). Usunięcie konta musi objąć także rekord uczestnika i zgody; pozostawienie rekordu uczestnika bez konta to błąd w realizacji prawa do usunięcia.

---

## F-12 — Plan pielgrzyma z backendu

**Cel:** ekran planu renderuje dni i wydarzenia z kolekcji PocketBase, z nagłówkiem dnia, trasą, szyną czasu i typem wydarzenia; zastępuje `PlanView.vue` i importowany `plan.json` z prototypu.

**Kontekst:** audyt poz. 5: `plan.json` ma 1 dzień i 6 wydarzeń, `day` jest etykietą używaną jako klucz `v-for` (`legacy/pielgrzym-vue/src/views/PlanView.vue:5`), `time`/`end` to stringi `"HH:MM"` bez strefy, brak daty ISO i brak `pilgrimageId`. Mockupy pokazują szynę czasu, typ wydarzenia (Pobudka/Liturgia/Wymarsz) i wyszarzenie postoju — czego aplikacja nie implementuje (`docs/recon/02-stitch-design-spec.md` §6.1). Przycisk „Pobierz pełny plan (PDF)” jest dziś atrapą: `window.print()` (`PlanView.vue:16,26`, audyt poz. 11).

**Zależy od:** F-04, F-06, F-09

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/web/src/features/plan/views/PlanView.vue` | lista dni i wydarzeń z szyną czasu |
| utwórz | `apps/web/src/features/plan/components/EventRow.vue` | wiersz harmonogramu: godzina, typ, tytuł, miejsce, strzałka |
| utwórz | `apps/web/src/features/plan/components/DayHeader.vue` | nagłówek dnia: numer, data, trasa, linia pod spodem |
| utwórz | `apps/web/src/features/plan/components/EventTypeChip.vue` | chip/etykieta typu wydarzenia z ikoną |
| utwórz | `apps/web/src/features/plan/stores/plan.ts` | dni i wydarzenia z `withCache`, stan `loading`/`stale`/`error` |
| utwórz | `apps/web/src/features/plan/styles/print.css` | arkusz `@media print` dla eksportu planu |
| zmień | `apps/web/src/locales/pl.json` | klucze `plan.*`, `eventType.*` |

**Jak to zrobić (kroki):**
1. `planStore.load(pilgrimageId)`: pobierz dni (`contentRepo.days`) i wydarzenia (`contentRepo.events`), połącz po `dayId`, posortuj po `startAt`, zapisz w cache (TTL 6 h) i wystaw `state` + `lastUpdatedAt`.
2. `DayHeader`: numer dnia i data z `Intl.DateTimeFormat` w lokalizacji z i18n (bez ręcznego `toLocaleDateString('pl-PL')` rozsianego po kodzie — ADR-0008 pkt 6); trasa z pola `route`.
3. `EventRow`: kolumna lewa 80 px z godziną (`startAt` w czasie lokalnym urządzenia) i etykietą typu, prawa z tytułem, miejscem i ikoną; cały wiersz jest linkiem do `/plan/:id`. Wydarzenia typu `odpoczynek` renderuj wyszarzone (`opacity: 0.6`), bez linku.
4. `EventTypeChip`: mapowanie typu na ikonę i klucz tłumaczenia; nieznany typ z backendu renderuj jako `eventType.inne`, nie wywalaj widoku.
5. Stan pusty: brak opublikowanego planu → `EmptyState` z kluczem `plan.empty` („Plan nie został jeszcze opublikowany”) — dziś ten stan jest nieosiągalny (audyt poz. 21).
6. „Pobierz plan” uruchamia `window.print()` z arkuszem `print.css` (nagłówki dni, brak nawigacji, brak przycisków). Generowanie PDF po stronie klienta wymaga nowej zależności — patrz Ryzyka.
7. Odświeżanie: `pull-to-refresh` (`v-pull-to-refresh`) woła `revalidate()` i pokazuje wynik („Zaktualizowano” albo komunikat błędu), nigdy nie blokując widoku.

**Kontrakt / interfejsy:**
- `usePlanStore()` → `{ days: ComputedRef<DayWithEvents[]>; state: Ref<CacheState>; lastUpdatedAt: Ref<string | null>; load(pilgrimageId: string): Promise<void>; revalidate(): Promise<Result<void>> }`
- `interface DayWithEvents { readonly day: Day; readonly events: readonly Event[] }`
- `EventTypeChip` props: `{ type: EventType }`; mapowanie ikon: `pobudka` → `alarm`, `modlitwa` → `menu_book`, `msza` → `church`, `wyklad` → `school`, `posilek` → `restaurant`, `wymarsz` → `directions_walk`, `odpoczynek` → `hotel`, `inne` → `event_note`.
- `data-testid`: `plan-day-<numer>`, `plan-event-<id>`, `plan-empty`, `plan-stale-badge`.

**Testy (obowiązkowe):**
- `apps/web/src/features/plan/__tests__/plan.spec.ts`: (a) dwa dni i trzy wydarzenia renderują się w kolejności `startAt`, z godziną w czasie lokalnym; (b) wydarzenie bez `endAt` renderuje się bez kreski „do”; (c) nieznany `type` z API renderuje `eventType.inne` bez błędu.
- Test negatywny: API zwraca `500` przy pustym cache → widok pokazuje stan `error` z przyciskiem „Spróbuj ponownie”; API zwraca `500` przy wypełnionym cache → widok nadal pokazuje dane i znacznik `stale`.
- Test cache: drugie wejście na `/plan` w trybie offline renderuje plan i nie pokazuje spinnera.
- Komenda: `npm run test -w @ordynariat/web -- plan`.

**Kryteria akceptacji:**
- [ ] Plan pochodzi wyłącznie z repozytorium; w kodzie nie ma importu `plan.json` ani `prayers.json` z bundla.
- [ ] Każde wydarzenie prowadzi do `/plan/:id` (poza postojami).
- [ ] Data i godzina są formatowane z `Intl` z lokalizacją z i18n, a godziny prezentowane w strefie urządzenia (dane w UTC).
- [ ] Stan pusty i stan błędu są osiągalne (testy) i zrozumiałe dla użytkownika nietechnicznego.

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/web -- plan` → wklejony wynik.
- Zrzut ekranu planu na 360 px i 1280 px oraz zrzut wydruku (`Ctrl+P`) z nagłówkami dni.
- Zrzut ekranu stanu offline ze znacznikiem „dane z HH:MM”.

**ADR:** ADR-0005 (offline-first, TTL, znacznik świeżości), ADR-0008 (formatowanie dat przez `Intl`), ADR-0007 (trasa `/plan/:id`).
**Ryzyka / uwagi:** Prawdziwy eksport PDF wymaga biblioteki po stronie klienta — do czasu ADR-a zostaje druk przeglądarki z arkuszem `print.css` (wymaga nowego ADR-00XX: generowanie PDF planu). Nie usuwaj pola `tips` z modelu — mockup pokazuje „Wskazania” na ekranie wydarzenia (F-13).

---

## F-13 — Szczegóły wydarzenia: szyna czasu, typ wydarzenia, logistyka grup

**Cel:** ekran wydarzenia pokazuje godzinę, miejsce z możliwością nawigacji, opis ze wskazaniami, kolor liturgiczny, kontakt do koordynatora oraz składy grup z kolorami; obsługuje też stan „nie znaleziono wydarzenia”.

**Kontekst:** prototyp renderuje tylko godzinę, miejsce, opis, `tips`, grupy jako płaskie chipy „nazwa · sektor” bez koloru oraz link OSM (`legacy/pielgrzym-vue/src/views/EventView.vue:6-21,29-32`). Mockupy dodają: hero z godziną, kolor liturgiczny w calloucie, adres z placeholderem mapy, CTA „Pokaż trasę na mapie” i „Kontakt do koordynatora”, a także swatche kolorów grup (`docs/recon/02-stitch-design-spec.md` §6.1). Brak trafienia w wydarzenie jest dziś obsługiwany stanem pustym (`EventView.vue:34`) — ten stan zostaje.

**Zależy od:** F-12

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/web/src/features/plan/views/EventView.vue` | szczegóły wydarzenia z sekcjami |
| utwórz | `apps/web/src/features/plan/components/EventTimeRail.vue` | pionowa szyna czasu z godziną startu i końca |
| utwórz | `apps/web/src/features/plan/components/GroupList.vue` | lista grup ze swatchem koloru i sektorem |
| utwórz | `apps/web/src/features/plan/components/LocationCard.vue` | miejsce, adres, CTA „Nawiguj” (OSM) i „Pokaż trasę na mapie” |
| utwórz | `apps/web/src/features/plan/composables/useEventById.ts` | wyszukanie wydarzenia w planie z cache, bez dodatkowego żądania |

**Jak to zrobić (kroki):**
1. `useEventById(id)` szuka wydarzenia w danych już wczytanych przez `planStore`; przy braku trafienia pokaż `EmptyState` z kluczem `plan.eventNotFound` i linkiem do `/plan` (zachowanie z `EventView.vue:34`).
2. `EventTimeRail`: godzina startu i końca w `<time datetime="...">` (ISO), etykieta typu wydarzenia pod godziną — wizualnie zgodnie z mockupem (`plan_pielgrzyma`, wiersz harmonogramu).
3. `LocationCard`: nazwa miejsca i adres; przycisk „Nawiguj” otwiera `https://www.openstreetmap.org/?mlat=<lat>&mlon=<lng>#map=16/<lat>/<lng>` w nowej karcie z `rel="noopener"`; gdy brak współrzędnych, przycisk jest nieaktywny z podpowiedzią `plan.noCoordinates`.
4. Sekcja „Opis i wskazania”: opis jako tekst (bez `v-html`), lista `tips` jako `<ul>`; gdy `liturgicalColor` jest ustawiony, pokaż callout z lewym paskiem 4 px (`v-alert` `border="start"`) i etykietą `plan.liturgicalColor`.
5. Sekcja „Osoba kontaktowa”: imię, rola i przycisk `tel:` z numerem z backendu; zakaz wstawiania numeru zastępczego (`tel:+48000000000` z `ContactView.vue:6,10,15,19` — audyt poz. 11). Brak kontaktu → sekcja ukryta.
6. `GroupList`: dla każdej grupy swatch 16×16 px z kolorem z pola `color` (nowe pole w modelu — wymaga migracji w E1) oraz chip sektora; gdy koloru brak, użyj tokenu `--utd-color-primary` i nie wymyślaj koloru.
7. CTA „Kontakt do koordynatora” prowadzi do `/kontakt` z zachowaniem kontekstu pielgrzymki; CTA „Pokaż trasę na mapie” prowadzi do `/mapa` (bez parametrów — kontekst z store).

**Kontrakt / interfejsy:**
- `useEventById(id: string): { event: ComputedRef<Event | null>; day: ComputedRef<Day | null>; found: ComputedRef<boolean> }`
- `EventTimeRail` props: `{ startAt: string; endAt: string | null; type: EventType }`.
- `GroupList` props: `{ groups: ReadonlyArray<{ name: string; sector: string; color: string | null }> }`.
- Wymagane pola modelu: `events.liturgical_color` (text, opcjonalne), `groups.color` (text, HEX, opcjonalne) — migracja w E1.
- `data-testid`: `event-title`, `event-time`, `event-place`, `event-nav-link`, `event-contact-phone`, `event-group-<nazwa>`, `event-not-found`.

**Testy (obowiązkowe):**
- `apps/web/src/features/plan/__tests__/eventView.spec.ts`: (a) wydarzenie z `endAt` pokazuje zakres „08:00–09:30”; (b) wydarzenie bez współrzędnych ma nieaktywny przycisk „Nawiguj”; (c) grupa bez koloru renderuje się z tokenem motywu (brak twardego HEX w DOM).
- Test negatywny: nieistniejące `id` → `event-not-found` i brak żądania do API (dane z planu).
- Komenda: `npm run test -w @ordynariat/web -- eventView`.

**Kryteria akceptacji:**
- [ ] Telefon kontaktowy pochodzi z backendu; w kodzie nie ma numeru zastępczego.
- [ ] Opis i wskazania renderują się jako tekst, bez `v-html` (AGENTS.md §5).
- [ ] Kolory grup pochodzą z danych; brak koloru nie psuje widoku.
- [ ] Link „Nawiguj” ma `rel="noopener"` i otwiera się w nowej karcie.

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/web -- eventView` → wklejony wynik.
- Zrzuty ekranu: wydarzenie z grupami i kolorami, wydarzenie bez współrzędnych, stan „nie znaleziono”.
- Wklejony fragment DOM z `<time datetime="...">`.

**ADR:** ADR-0007 (trasa `/plan/:id`), ADR-0005 (dane z cache), AGENTS.md §5 (zakaz `v-html`).
**Ryzyka / uwagi:** Dodanie pola `color` do grup i `liturgical_color` do wydarzeń zmienia model danych — wymaga migracji i wpisu w `docs/architecture/model-danych.md` w tym samym PR (ADR-0010 pkt 11). Nie kopiuj kolorów grup z mockupów (`#FFD700`, `#0000FF`, `#4B5320`) jako stałych — to dane, nie design.

---

## F-14 — Modlitwy z backendu

**Cel:** lista kategorii modlitw i treść modlitwy pochodzą z kolekcji PocketBase, a nie z bundla; Ulubione i udostępnianie działają bez wyjątków i bez `alert()`.

**Kontekst:** audyt poz. 9: `PrayerView.vue:16` i `PrayerDetailView.vue:18` importują `prayers.json` bezpośrednio, więc modlitwy nie mogą się zaktualizować bez nowego builda, a `favs` (`library.js:33,73-76`) mogą wskazywać na `id`, których po migracji do backendu już nie będzie. `PrayerDetailView.vue:31` używa `alert()` jako fallbacku schowka (audyt poz. 18), a treść renderowana jest przez `white-space: pre-line` (`style.css:201`). Trasy `/modlitwa` i `/duch` renderowały ten sam widok pod dwoma zakładkami (audyt poz. 10) — w nowym routerze jest jedna trasa `/modlitwy` (F-02).

**Zależy od:** F-04, F-09

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/web/src/features/prayers/views/PrayersView.vue` | lista kategorii z kafelkiem ikony i strzałką |
| utwórz | `apps/web/src/features/prayers/views/PrayerDetailView.vue` | treść modlitwy, ulubione, udostępnianie |
| utwórz | `apps/web/src/features/prayers/components/PrayerText.vue` | render treści wieloakapitowej bez `v-html` |
| utwórz | `apps/web/src/features/prayers/stores/prayers.ts` | kategorie, modlitwy, ulubione, `withCache` |
| utwórz | `apps/web/src/features/prayers/persistence/favorites.ts` | ulubione w `localStorage` pod kluczem `ordynariat:favorites:<pilgrimageId>` |
| utwórz | `apps/web/src/features/prayers/composables/useShare.ts` | Web Share API z fallbackiem na schowek i `v-snackbar` |
| zmień | `apps/web/src/locales/pl.json` | klucze `prayers.*` |

**Jak to zrobić (kroki):**
1. `prayersStore.load(pilgrimageId)` pobiera modlitwy przez `contentRepo.prayers`, cache TTL 24 h, sortowanie po `order` (pole liczbowe z modelu) i grupowanie po `category`.
2. `PrayersView`: sekcje kategorii z nagłówkiem i listą pozycji (kafelek ikony 48 px + tytuł + strzałka) — dokładnie jak w mockupie `modlitwa_ekran_g_wny`. Pusty stan `prayers.empty`.
3. `PrayerText`: treść jako `<p>` dzielone po pustych liniach, styl `white-space: pre-line`; żadnego `v-html` (AGENTS.md §5, R-07).
4. Ulubione: `favorites.ts` trzyma wyłącznie identyfikatory w `localStorage`, klucz per pielgrzymka; przełączenie pielgrzymki (F-09) nie miesza ulubionych. Po migracji do backendu identyfikatory są trwałe (PocketBase ID), więc lista nie „gnije”.
5. Udostępnianie: `useShare()` najpierw `navigator.share` (tytuł + tekst), a gdy API niedostępne — `navigator.clipboard.writeText` i `v-snackbar` `prayers.copied`. Zakaz `alert()` (audyt poz. 18). Odmowa uprawnień do schowka → komunikat `prayers.copyFailed`.
6. Ulubione pokazuj na liście jako wypełnioną ikonę; filtr „tylko ulubione” z zapamiętaniem stanu w `sessionStorage` (nie w URL i nie w bazie).
7. Nie zapisuj treści modlitwy w `localStorage` — tylko w IndexedDB przez `withCache`.

**Kontrakt / interfejsy:**
- `usePrayersStore()` → `{ items: ComputedRef<Prayer[]>; byCategory: ComputedRef<Map<string, Prayer[]>>; state: Ref<CacheState>; favorites: ComputedRef<string[]>; toggleFavorite(id: string): void; load(pilgrimageId: string): Promise<void> }`
- `useShare()` → `{ canShare: ComputedRef<boolean>; share(payload: { title: string; text: string }): Promise<'shared' | 'copied' | 'failed'> }`
- Klucz `ordynariat:favorites:<pilgrimageId>`: `string[]` identyfikatorów modlitw.
- `data-testid`: `prayers-list`, `prayers-category-<nazwa>`, `prayer-detail-text`, `prayer-favorite-toggle`, `prayer-share`.

**Testy (obowiązkowe):**
- `apps/web/src/features/prayers/__tests__/prayers.spec.ts`: (a) lista grupuje modlitwy po kategorii i zachowuje kolejność z pola `order`; (b) treść z podwójnymi nowymi liniami renderuje się jako osobne akapity; (c) przełączenie ulubionego zapisuje identyfikator i przeżywa ponowne zamontowanie.
- Test negatywny: `navigator.share` rzuca wyjątek (użytkownik anulował) → brak komunikatu błędu i brak wywołania schowka; `navigator.clipboard` niedostępny → `prayers.copyFailed`, brak `alert()`.
- Test izolacji: ulubione pielgrzymki A nie są widoczne po przełączeniu na pielgrzymkę B.
- Komenda: `npm run test -w @ordynariat/web -- prayers`.

**Kryteria akceptacji:**
- [ ] W kodzie nie ma importu `prayers.json` ani `alert()`.
- [ ] Treść modlitwy jest renderowana bez `v-html` i zachowuje podział na akapity.
- [ ] Ulubione są rozdzielone per pielgrzymka i nie zależą od stanu w pamięci komponentu.
- [ ] Lista i treść działają offline po pierwszym wczytaniu.

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/web -- prayers` → wklejony wynik.
- Zrzuty ekranu listy kategorii i treści modlitwy (tryb jasny i ciemny).
- Wklejony fragment implementacji `useShare` z obsługą trzech wyników.

**ADR:** ADR-0005 (cache treści, TTL), ADR-0008 (teksty z `pl.json`), AGENTS.md §5 (zakaz `v-html`).
**Ryzyka / uwagi:** Jeżeli organizator będzie chciał formatowania w treści modlitwy (pogrubienia), potrzebny będzie sanitizator HTML i nowy ADR — do tego czasu renderujemy czysty tekst. Nie przenoś pola `sub` z `prayers.json` bez decyzji: w nowym modelu odpowiednikiem jest `lead` (krótkie wprowadzenie) — nazwa pola musi być zgodna z migracją E1.

---

## F-15 — Śpiewnik z wyszukiwaniem i filtrem, dane z backendu

**Cel:** lista pieśni pochodzi z kolekcji PocketBase, a wyszukiwanie działa po tytule, kategorii i pierwszej linii tekstu — bez rozróżniania polskich znaków diakrytycznych i z etykietą pola dla czytników ekranu.

**Kontekst:** prototyp filtruje lokalnie w widoku (`legacy/pielgrzym-vue/src/views/SongbookView.vue:6-18`), a pole wyszukiwania nie ma `<label>` (audyt poz. 12) ani własnego stanu poza komponentem. Dane pochodzą z `songs.json` (5 pieśni, 18 linii) bez `pilgrimageId` i bez paginacji (audyt poz. 5). Mockup `piewnik` pokazuje pole wyszukiwania wysokości 48 px z ikoną, listę z tytułem, tagiem kategorii, skrótem tekstu i chipem akordów.

**Zależy od:** F-04, F-09

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/web/src/features/songbook/views/SongbookView.vue` | lista pieśni z wyszukiwaniem i filtrem kategorii |
| utwórz | `apps/web/src/features/songbook/components/SongListItem.vue` | wiersz listy: tytuł, tag kategorii, skrót pierwszej linii, chip akordów |
| utwórz | `apps/web/src/features/songbook/components/ChordChips.vue` | chip z pierwszymi 4 akordami (bez powtórzeń) |
| utwórz | `apps/web/src/features/songbook/composables/useSongFilter.ts` | filtrowanie i wyszukiwanie odporne na diakrytyki |
| utwórz | `apps/web/src/features/songbook/stores/songbook.ts` | pieśni z `withCache`, TTL 24 h, stan `CacheState` |
| utwórz | `apps/web/src/shared/text/normalize.ts` | `normalizeForSearch(text)` — usuwa diakrytyki i sprowadza do małych liter |
| zmień | `apps/web/src/locales/pl.json` | klucze `songbook.*` |

**Jak to zrobić (kroki):**
1. `songbookStore.load(pilgrimageId)` pobiera pieśni przez `contentRepo.songs`, cache TTL 24 h, sortowanie po `title` z `Intl.Collator('pl')`.
2. `useSongFilter(songs, query, category)` zwraca listę przefiltrowaną; `normalizeForSearch` sprowadza `ą→a`, `ć→c`, `ę→e`, `ł→l`, `ń→n`, `ó→o`, `ś→s`, `ź/ż→z` i usuwa wielokrotne spacje. Użytkownik wpisujący „spiew” znajduje „Śpiew”.
3. Pole wyszukiwania: `v-text-field` z `label` z `t('songbook.search')` (nie tylko placeholder — audyt poz. 12), `prepend-inner-icon="search"`, `clearable`, `data-testid="songbook-search"`; opóźnienie 250 ms (debounce) przed przeliczeniem listy.
4. Filtr kategorii: `v-chip-group` z wartościami z backendu; wybór zapisuj w `sessionStorage` pod kluczem `ordynariat:songbook:filter` (znika po zamknięciu karty).
5. `ChordChips`: pierwsze 4 unikalne akordy z pierwszych 6 linii pieśni; każdy chip jest etykietą, nie linkiem.
6. Brak wyników → komunikat `songbook.noResults` z przyciskiem „Wyczyść filtry” (prototyp ma sam komunikat — `SongbookView.vue:18`).
7. Lista wydajna: `v-virtual-scroll` przy więcej niż 100 pieśniach; wiersz ma stałą wysokość, żeby uniknąć przesunięć układu (CLS < 0,1 z ADR-0005).

**Kontrakt / interfejsy:**
- `useSongFilter(items: ReadonlyArray<Song>, query: Ref<string>, category: Ref<string | null>): ComputedRef<Song[]>`
- `normalizeForSearch(value: string): string` — wspólne dla wyszukiwania pieśni, modlitw i listy uczestników w panelu (E3-04).
- `useSongbookStore()` → `{ items: ComputedRef<Song[]>; state: Ref<CacheState>; load(pilgrimageId: string): Promise<void>; revalidate(): Promise<Result<void>> }`
- `data-testid`: `songbook-search`, `songbook-filter-<kategoria>`, `songbook-item-<slug>`, `songbook-no-results`.

**Testy (obowiązkowe):**
- `apps/web/src/features/songbook/__tests__/songFilter.spec.ts`: (a) zapytanie `spiew` znajduje pieśń „Śpiew wieczorny”; (b) zapytanie `BARKA` znajduje „Barka” (wielkość liter bez znaczenia); (c) filtr kategorii zawęża wyniki i łączy się z zapytaniem.
- Test negatywny: zapytanie bez trafień → `songbook-no-results`, lista pusta, brak błędu w konsoli.
- Test a11y: pole wyszukiwania ma powiązany `<label>` (asercja na `getByLabelText`) i jest osiągalne klawiaturą.
- Komenda: `npm run test -w @ordynariat/web -- songbook`.

**Kryteria akceptacji:**
- [ ] Wyszukiwanie ignoruje polskie znaki diakrytyczne i wielkość liter.
- [ ] Pole wyszukiwania ma etykietę widoczną dla czytnika ekranu.
- [ ] Lista pieśni pochodzi z backendu i działa offline po pierwszym wczytaniu.
- [ ] Przy 100+ pieśniach przewijanie nie powoduje zauważalnych opóźnień (pomiar z P-10).

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/web -- songbook` → wklejony wynik.
- Zrzut ekranu listy z wpisanym zapytaniem bez diakrytyków i wynikiem trafienia.
- Wklejony fragment `normalizeForSearch` i lista par wejście → wyjście.

**ADR:** ADR-0005 (cache treści), ADR-0008 (teksty i sortowanie przez `Intl`), ADR-0004 (komponenty Vuetify).
**Ryzyka / uwagi:** Nie przenoś filtrowania do komponentu — ma żyć w composable, bo ten sam mechanizm wykorzysta panel (E3-08). Pole `tags` z prototypu zostaje w modelu jako lista tagów, ale wyszukiwanie po tagach nie jest wymagane w v1.

---

## F-16 — Widok pieśni: `ChordDiagram`, kolor z tokenu, stepper czcionki

**Cel:** ekran pieśni pokazuje metadane, diagramy unikalnych akordów i linie tekstu z akordami; rozmiar czcionki sterowany jest z trybu dużego tekstu (wspólnego z ustawieniami), a `ChordDiagram` zachowuje funkcjonalność z prototypu z kolorem pobieranym z motywu.

**Kontekst:** `legacy/pielgrzym-vue/src/components/ChordDiagram.vue:22` przekazuje `svguitar` twardy kolor `'#35444C'`, który w trybie ciemnym zostaje ciemny na ciemnym tle (audyt poz. 13). `SongView.vue:16,32` ma niezależny stepper rozmiaru czcionki (14→20 px), który resetuje się przy wyjściu z widoku i nie jest powiązany z klasą `body.big-text` (audyt poz. 12). Kopiowanie tekstu łapie błąd schowka bez komunikatu, mimo komunikatu „Skopiowano!” na sukcesie (`SongView.vue:40`, audyt poz. 18).

**Zależy od:** F-05, F-15

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/web/src/features/songbook/views/SongView.vue` | metadane, diagramy, linie tekstu, akcje (kopiuj, rozmiar tekstu) |
| utwórz | `apps/web/src/features/songbook/components/SongLine.vue` | pojedyncza linia: akordy nad tekstem, poprawna semantyka |
| utwórz | `apps/web/src/features/songbook/components/FontSizeStepper.vue` | stepper rozmiaru tekstu zapisujący stan w preferencjach |
| utwórz | `apps/web/src/features/songbook/composables/useUniqueChords.ts` | unikalne akordy z pieśni w kolejności występowania |
| zmień | `packages/ui/src/components/ChordDiagram.vue` | kolor z `useTheme()` zamiast `'#35444C'` (patrz F-05) |
| zmień | `apps/web/src/locales/pl.json` | klucze `song.*` |

**Jak to zrobić (kroki):**
1. `useUniqueChords(song)` zwraca akordy w kolejności pierwszego wystąpienia (bez duplikatów, bez pustych), maksymalnie 12; dla każdego renderuj `ChordDiagram` w siatce 3 kolumn (mobile) i 6 kolumn (desktop).
2. `SongLine`: akordy w osobnym wierszu nad tekstem z zachowaniem pozycji; gdy linia nie ma akordów, renderuj sam tekst; użyj `<pre>`-owej semantyki tylko wtedy, gdy to konieczne dla zachowania odstępów — nie używaj tabel do układu.
3. `FontSizeStepper`: trzy poziomy (`100%`, `115%`, `130%`) zapisywane w `ordynariat:prefs.bigTextScale` i stosowane przez zmienną CSS `--utd-font-scale` na `<html>`. Stepper i przełącznik „Duży tekst” w ustawieniach (F-20) operują na TYM SAMYM stanie — koniec z niezależnym, gubionym stepperem z `SongView.vue:32`.
4. Kopiowanie: `navigator.clipboard.writeText`; sukces → `v-snackbar` `song.copied`; błąd/odmowa → `song.copyFailed`. Zakaz `alert()` i zakaz cichego połknięcia błędu.
5. Brak trafienia w `slug` → `EmptyState` z linkiem do `/spiewnik` (zachowanie z `SongView.vue:20`).
6. Nie dodawaj transpozycji ani odtwarzania dźwięku — mockupy je pokazują, ale aplikacja ich nie ma i wymagają osobnej decyzji (patrz Ryzyka).
7. Nie zmieniaj interfejsu `ChordDiagram` (propsy `{ chord, size }`) — jest używany także przez panel i przyszłe widoki.

**Kontrakt / interfejsy:**
- `useUniqueChords(song: Song, limit = 12): ComputedRef<string[]>`
- `FontSizeStepper` — brak propsów; czyta i zapisuje `prefsStore.bigTextScale`.
- `--utd-font-scale` (wartości `1`, `1.15`, `1.3`) jest jedynym mechanizmem skalowania; klasy `utd-text-*` używają go przez `calc()`.
- `data-testid`: `song-title`, `song-chord-<akord>`, `song-copy`, `song-font-stepper`.

**Testy (obowiązkowe):**
- `apps/web/src/features/songbook/__tests__/songView.spec.ts`: (a) pieśń z akordami `D G D` renderuje dwa diagramy (bez duplikatu `D`); (b) zmiana rozmiaru tekstu zapisuje wartość w `ordynariat:prefs` i po ponownym montażu widok startuje z zapisanym rozmiarem; (c) kliknięcie „Kopiuj” wywołuje `clipboard.writeText` z pełnym tekstem pieśni.
- Test negatywny: `navigator.clipboard` odrzuca obietnicę → `song.copyFailed`, brak `alert()`, brak fałszywego komunikatu sukcesu.
- Test motywu: `ChordDiagram` w trybie ciemnym używa koloru z motywu (asercja na wartość przekazaną do `svguitar`), nie stałej `#35444C`.
- Komenda: `npm run test -w @ordynariat/web -- songView`.

**Kryteria akceptacji:**
- [ ] W kodzie nie ma stałej `#35444C` ani żadnego koloru heksadecymalnego w komponencie pieśni.
- [ ] Rozmiar tekstu ustawiony w widoku pieśni jest widoczny po powrocie na ten ekran i pokrywa się z ustawieniem „Duży tekst”.
- [ ] Kopiowanie zawsze daje informację zwrotną (sukces albo błąd).
- [ ] Diagramy chwytów renderują się poprawnie w obu motywach (zrzuty ekranu).

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/web -- songView` → wklejony wynik.
- Zrzuty ekranu widoku pieśni w trybie jasnym i ciemnym oraz przy powiększeniu 130%.
- Wklejony fragment `FontSizeStepper` pokazujący zapis do preferencji.

**ADR:** ADR-0004 (komponenty i motyw), ADR-0008 (teksty), AGENTS.md §8.3 (zakaz kolorów heksadecymalnych w komponentach).
**Ryzyka / uwagi:** Transpozycja akordów i odtwarzanie dźwięku z mockupów nie wchodzą w zakres — wymagają osobnego zadania i ADR-a (biblioteka audio). `svguitar` pozostaje zależnością tylko w `packages/ui` — nie duplikuj importu w aplikacji.

---

## F-17 — Mapa (Leaflet): warstwy, punkty z backendu, geolokalizacja, escapowanie popupów

**Cel:** mapa pokazuje trasę i punkty z backendu, przełącza warstwy „Trasa” i „Atrakcje”, obsługuje geolokalizację wraz z odmową uprawnień i renderuje treści popupów w sposób wykluczający wstrzyknięcie HTML.

**Kontekst:** audyt poz. 15: `legacy/pielgrzym-vue/src/views/MapView.vue:44-45,55,63` składa HTML przez interpolację pól danych (`title`, `desc`, `place`, `time`) i wstrzykuje go przez `bindPopup`; dziś dane są statyczne, ale po podłączeniu panelu i PocketBase to stored XSS. Audyt poz. 18: geolokalizacja nie ma callbacku błędu (`MapView.vue:95`), więc odmowa uprawnień to cicha nic. Audyt poz. 13: twarde `#35444c` dla polilinii i markera (`MapView.vue:59,97`) zostają ciemne na ciemnym tle. Mockupy dodają warstwę „Atrakcje”, kontrolki 40×40 px i typy markerów (`docs/recon/02-stitch-design-spec.md` §6.1).

**Zależy od:** F-04, F-09

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/web/src/features/map/views/MapView.vue` | kontener mapy, warstwy, kontrolki |
| utwórz | `apps/web/src/features/map/components/MapPopup.vue` | komponent treści popupu renderowany przez Vue (bez HTML z danych) |
| utwórz | `apps/web/src/features/map/composables/useMapLayers.ts` | warstwy „Trasa” i „Atrakcje”, markery, polilinia |
| utwórz | `apps/web/src/features/map/composables/useGeolocation.ts` | `requestLocation()` z obsługą odmowy i błędu |
| utwórz | `apps/web/src/features/map/stores/mapPoints.ts` | punkty z backendu (`withCache`, TTL 7 dni) |
| utwórz | `apps/web/src/features/map/styles/map.css` | styl kontrolek 40×40 px i warstw Leaflet, kolory z tokenów |
| zmień | `apps/web/src/locales/pl.json` | klucze `map.*`, `map.geolocationDenied` |

**Jak to zrobić (kroki):**
1. Inicjalizuj Leaflet w `MapContainer` (`onMounted`), z `map.remove()` w `onBeforeUnmount` (jak w `MapView.vue:104`) i `zoomControl: false`; kontrolki +/− i „moja lokalizacja” zbuduj jako `40×40 px` przyciski w prawym górnym narożniku (mockup `mapa_i_atrakcje_pielgrzymki:209-219`).
2. Warstwy: `trasa` (polilinia po współrzędnych wydarzeń) i `atrakcje` (punkty z kolekcji `map_points`). Przełącznik to `v-tabs` z podkreśleniem, stan aktywny tylko kolorem i podkreśleniem + `aria-selected` (audyt poz. 12: stan przekazywany wyłącznie kolorem).
3. POPUPY — wymóg bezpieczeństwa: żadne pole z backendu nie może trafić do HTML. Zbuduj treść popupu jako element DOM: `const el = document.createElement('div')`, wartości wstawiaj przez `el.textContent` albo zamontuj komponent `MapPopup` przez `createApp(MapPopup, { point })` i przekaż `el` jako `content` do `L.popup`. Zakaz `bindPopup(htmlString)` z interpolacją (audyt poz. 15). Dodatkowo ustaw `maxWidth` i `autoPan`.
4. `useGeolocation()`: `navigator.geolocation.getCurrentPosition` z `enableHighAccuracy: false`, `timeout: 10000`; obsłuż wszystkie trzy przypadki: sukces (marker + wyśrodkowanie), odmowa `PERMISSION_DENIED` (komunikat `map.geolocationDenied` z instrukcją włączenia uprawnień), błąd/timeout (komunikat `map.geolocationError`). Nigdy nie zostawiaj cichego braku reakcji (audyt poz. 18).
5. Kolory: polilinia i marker lokalizacji z tokenów motywu (`--utd-color-primary`, `--utd-color-error`), NIE z `#35444c`/`#ba1a1a` wpisanych w komponent (audyt poz. 13). W trybie ciemnym użyj kafelków jasnych z filtrem `filter: invert(1) hue-rotate(180deg)` na warstwie kafelków albo pozostaw kafelki jasne — decyzja wizualna do potwierdzenia na zrzucie.
6. Popup zawiera przycisk „Zapisz punkt” (F-18) oraz „Nawiguj”; przycisk musi być prawdziwym `<button>`, nie `<a href="#">`.
7. Atrybucja OSM jest obowiązkowa i widoczna (`L.control.attribution`), zgodnie z warunkami dostawcy kafelków.

**Kontrakt / interfejsy:**
- `useMapLayers()` → `{ route: ComputedRef<MapPoint[]>; attractions: ComputedRef<MapPoint[]>; setLayer(layer: 'route' | 'attractions'): void; activeLayer: Ref<'route' | 'attractions'> }`
- `useGeolocation()` → `{ status: Ref<'idle' | 'requesting' | 'granted' | 'denied' | 'error'>; position: Ref<{ lat: number; lng: number } | null>; requestLocation(): Promise<void> }`
- `MapPoint` = `{ id, pilgrimageId, title, description, lat, lng, kind: 'stop' | 'water' | 'attraction' | 'other', distanceMeters: number | null }` (`dist` z prototypu staje się liczbą — audyt poz. 5).
- `data-testid`: `map-container`, `map-layer-route`, `map-layer-attractions`, `map-locate`, `map-popup-<id>`, `map-save-point-<id>`.

**Testy (obowiązkowe):**
- `apps/web/src/features/map/__tests__/mapPopup.spec.ts` (test bezpieczeństwa): punkt o `title = '<img src=x onerror="window.__pwned=1">'` renderuje się jako TEKST; `window.__pwned` pozostaje `undefined`, a w DOM nie ma elementu `img`.
- `apps/web/src/features/map/__tests__/geolocation.spec.ts`: (a) odmowa uprawnień → `status = 'denied'` i widoczny komunikat; (b) timeout → `status = 'error'`; (c) sukces → marker lokalizacji dodany dokładnie raz.
- Test negatywny: punkty z backendu bez współrzędnych są pomijane bez wywalania mapy; brak punktów → `EmptyState` na warstwie „Atrakcje”.
- Komenda: `npm run test -w @ordynariat/web -- map`.

**Kryteria akceptacji:**
- [ ] W kodzie nie ma ani jednego wywołania `bindPopup` z łańcuchem HTML zbudowanym z danych.
- [ ] Odmowa uprawnień geolokalizacyjnych daje czytelny komunikat po polsku.
- [ ] Przełączenie warstwy nie przeładowuje mapy i nie gubi pozycji ani zoomu.
- [ ] Atrybucja dostawcy kafelków jest widoczna na każdym ekranie mapy.

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/web -- map` → wklejony wynik, w tym test XSS.
- Zrzuty ekranu: warstwa „Trasa”, warstwa „Atrakcje”, popup z przyciskiem, komunikat po odmowie uprawnień.
- Wklejony fragment kodu tworzący popup (`createApp` + `content: el`).

**ADR:** wymaga nowego ADR-00XX: dostawca kafelków mapy, zakres geolokalizacji i przetwarzanie danych lokalizacyjnych (RODO) — dziś aplikacja używa OSM/Leaflet (`MapView.vue:76-79`), a ADR-y nie rozstrzygają ani dostawcy, ani polityki kafelków.
**Ryzyka / uwagi:** Kafelki OSM mają politykę użytkowania zakazującą zastosowań masowych — przy wzroście ruchu wymagany własny dostawca (część ADR-a). Geopozycja użytkownika nie może być wysyłana na serwer ani zapisywana w bazie — zostaje w pamięci przeglądarki. Leaflet ustawia `z-index` 400+ — kontener mapy musi mieć własny kontekst warstw, inaczej przykryje `v-app-bar`.

---

## F-18 — Zapisane punkty: potwierdzenie usunięcia i undo

**Cel:** lista zapisanych punktów pozwala nawigować do miejsca, a usunięcie punktu wymaga potwierdzenia i daje możliwość cofnięcia w ciągu 5 sekund.

**Kontekst:** audyt poz. 19: usunięcie punktu jest natychmiastowe i bez undo (`legacy/pielgrzym-vue/src/views/MapView.vue:16`, `SavedPointsView.vue:10`), a punkty trzymane są w `localStorage` razem z seedem z bundla (`places.json`, `library.js:32,63-72`) — po migracji do backendu seed przestaje mieć sens. Mockup `lista_dodanych_punkt_w` pokazuje kartę z chipem odległości i parą przycisków „Szczegóły”/„Nawiguj”.

**Zależy od:** F-17

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/web/src/features/map/views/SavedPointsView.vue` | lista punktów z akcjami |
| utwórz | `apps/web/src/features/map/components/SavedPointCard.vue` | karta punktu: tytuł, chip odległości, opis, akcje |
| utwórz | `apps/web/src/features/map/components/DeletePointDialog.vue` | potwierdzenie usunięcia |
| utwórz | `apps/web/src/features/map/stores/savedPoints.ts` | punkty zapisane lokalnie (IndexedDB, per pielgrzymka) + akcja `undoRemove()` |
| zmień | `apps/web/src/features/map/components/MapPopup.vue` | „Zapisz punkt” zapisuje do store'a, nie do `localStorage` |

**Jak to zrobić (kroki):**
1. `savedPointsStore` trzyma punkty w IndexedDB (magazyn `saved_points` w bazie `ordynariat-cache`, klucz `<pilgrimageId>:<id>`), a nie w `localStorage` — naprawa audytu poz. 7 i 9.
2. `remove(id)` przenosi punkt do pola `lastRemoved` (z znacznikiem czasu i pełnymi danymi) i dopiero po tym usuwa go z listy. `undoRemove()` przywraca punkt, jeśli od usunięcia minęło mniej niż 5 sekund.
3. Dialog potwierdzenia: `v-dialog` z tytułem `map.deleteConfirmTitle` i treścią zawierającą nazwę punktu; przyciski „Anuluj” i „Usuń”.
4. Po usunięciu pokaż `v-snackbar` z akcją „Cofnij” (`map.undo`) przez 5 s; po tym czasie `lastRemoved` jest czyszczony.
5. Karta punktu: chip odległości tylko wtedy, gdy `distanceMeters` jest liczbą — formatuj przez `Intl.NumberFormat('pl-PL', { style: 'unit', unit: 'kilometer' })`; brak wartości → brak chipu (nie pokazuj „null km”).
6. „Nawiguj” otwiera OSM z `rel="noopener"`; „Szczegóły” rozwija opis w miejscu (bez nowej trasy), żeby nie mnożyć tras.
7. Pusty stan: `EmptyState` z akcją „Przejdź do mapy” (`/mapa`) — prototyp ma tylko tekst (`SavedPointsView.vue:14`).

**Kontrakt / interfejsy:**
- `useSavedPointsStore()` → `{ items: ComputedRef<SavedMapPoint[]>; load(pilgrimageId: string): Promise<void>; save(point: SavedMapPoint): Promise<void>; remove(id: string): Promise<void>; undoRemove(): Promise<boolean>; canUndo: ComputedRef<boolean> }`
- `interface SavedMapPoint extends MapPoint { readonly savedAt: string }`
- `data-testid`: `saved-points-list`, `saved-point-<id>`, `saved-point-delete-<id>`, `saved-point-undo`, `saved-points-empty`.

**Testy (obowiązkowe):**
- `apps/web/src/features/map/__tests__/savedPoints.spec.ts` (fałszywy zegar): (a) `remove()` bez potwierdzenia nie usuwa punktu; (b) po potwierdzeniu punkt znika z listy, a `undoRemove()` w ciągu 5 s go przywraca; (c) po 5 s `canUndo` jest `false`, a punkt nie wraca.
- Test negatywny: punkt bez `distanceMeters` renderuje kartę bez chipu odległości; `undoRemove()` bez wcześniejszego usunięcia zwraca `false` i nic nie zmienia.
- Komenda: `npm run test -w @ordynariat/web -- savedPoints`.

**Kryteria akceptacji:**
- [ ] Usunięcie punktu zawsze wymaga potwierdzenia.
- [ ] Cofnięcie działa w oknie 5 s i jest dostępne z klawiatury (snackbar z akcją fokusowalną).
- [ ] Punkty są rozdzielone per pielgrzymka i przeżywają zamknięcie przeglądarki.
- [ ] W `localStorage` nie ma już klucza `pielgrzym:points` ani jego następcy.

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/web -- savedPoints` → wklejony wynik.
- Zrzuty ekranu: lista punktów, dialog potwierdzenia, snackbar z „Cofnij”.
- Zrzut ekranu IndexedDB z magazynem `saved_points`.

**ADR:** ADR-0005 (dane lokalne poza `localStorage`), ADR-0004 (dialog i snackbar Vuetify).
**Ryzyka / uwagi:** Snackbar z akcją musi mieć czas 5000 ms i pozostać dostępny dla czytnika ekranu — inaczej „Cofnij” istnieje tylko teoretycznie. Nie zapisuj punktów do backendu w tym zadaniu — to funkcja społecznościowa wymagająca decyzji o prywatności (nowy ADR).

---

## F-19 — Kontakt, aktualności i dokumenty z backendu

**Cel:** trzy ekrany informacyjne przestają być atrapami: dane kontaktowe, wpisy aktualności i pliki do pobrania pochodzą z kolekcji PocketBase, a numery telefonów i linki są prawdziwe.

**Kontekst:** audyt poz. 11 wymienia wszystkie atrapy naraz: cztery karty kontaktowe z tym samym numerem `tel:+48000000000` (`legacy/pielgrzym-vue/src/views/ContactView.vue:6,10,15,19`), lista dokumentów bez linków i plików (`InfoView.vue:17-20`), trzy wpisy aktualności zaszyte w komponencie (`InfoView.vue:44-48`). Dodatkowo jedna trasa widoku `InfoView.vue` obsługiwała cztery adresy (`/profil`, `/aktualnosci`, `/dokumenty`, `/ustawienia`) — audyt poz. 19 mapy migracji nakazuje rozbicie na niezależne widoki. Mockup `kontakt_i_wsparcie` pokazuje dodatkowo grupy komunikacyjne z brandingiem WhatsApp i linkiem do grupy.

**Zależy od:** F-04, F-09

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/web/src/features/contact/views/ContactView.vue` | opiekunowie, duchowni, grupy komunikacyjne |
| utwórz | `apps/web/src/features/contact/components/ContactPersonCard.vue` | karta osoby z przyciskiem `tel:` |
| utwórz | `apps/web/src/features/contact/components/CommunicationGroupCard.vue` | karta grupy z linkiem lub kopiowaniem nazwy |
| utwórz | `apps/web/src/features/news/views/NewsView.vue` i `NewsDetailView.vue` | lista i treść wpisu |
| utwórz | `apps/web/src/features/documents/views/DocumentsView.vue` | lista dokumentów z linkiem do pliku |
| utwórz | `apps/web/src/features/contact/stores/contact.ts`, `features/news/stores/news.ts`, `features/documents/stores/documents.ts` | `withCache`, TTL 12 h, stan `CacheState` |

**Jak to zrobić (kroki):**
1. `ContactView`: trzy sekcje (Opiekunowie, Duchowni, Grupy komunikacyjne) z danymi z `contentRepo.contactPersons(pilgrimageId)`. Karta osoby: imię, rola, telefon jako `<a href="tel:+48...">` z numerem widocznym w treści (użytkownik 60+ musi widzieć numer, nie tylko ikonę).
2. Walidacja telefonu: schemat zod wymaga formatu `+48` i 9 cyfr; numer nieprzechodzący walidacji NIE jest renderowany jako link, tylko jako tekst z ostrzeżeniem w logu deweloperskim (bez danych osobowych — maskuj numer).
3. Grupy komunikacyjne: jeśli grupa ma `inviteUrl`, pokaż przycisk „Dołącz” otwierający link z `rel="noopener noreferrer"`; jeśli nie ma — przycisk „Kopiuj nazwę” z `v-snackbar` (zachowanie z `ContactView.vue:29-41`, ale z komunikatem błędu).
4. `NewsView`: lista z tytułem, datą (`Intl.DateTimeFormat`) i skrótem; `NewsDetailView` renderuje treść jako tekst bez `v-html`; przy braku wpisu → `EmptyState` (`news.empty`).
5. `DocumentsView`: lista dokumentów z nazwą, rozmiarem (formatowanym przez `Intl.NumberFormat`) i typem; kliknięcie otwiera plik z PocketBase w nowej karcie (`rel="noopener"`, `download` dla plików). Brak pliku → pozycja nieaktywna z etykietą `documents.unavailable`.
6. Linki zewnętrzne (WhatsApp, dokumenty) muszą mieć `rel="noopener noreferrer"` i nie mogą przenosić danych osobowych w adresie — imię i e-mail NIE mogą trafiać do parametrów URL.
7. Uzupełnij `pl.json` o klucze `contact.*`, `news.*`, `documents.*`.

**Kontrakt / interfejsy:**
- `contactPersonSchema` i `newsItemSchema`, `documentFileSchema` w F-03; mapper `toContactPerson` obsługuje pole `phone` jako `string | null`.
- `contentRepo.contactPersons(pilgrimageId)`, `contentRepo.news(pilgrimageId)`, `contentRepo.documents(pilgrimageId)` — kontrakt z F-04.
- `CommunicationGroupCard` props: `{ name: string; inviteUrl: string | null; description?: string }`.
- `data-testid`: `contact-person-<id>`, `contact-phone-<id>`, `contact-group-<nazwa>`, `news-item-<id>`, `document-item-<id>`.

**Testy (obowiązkowe):**
- `apps/web/src/features/contact/__tests__/contact.spec.ts`: (a) karta z poprawnym numerem renderuje `<a href="tel:+48501234567">`; (b) karta z numerem niepoprawnym renderuje tekst bez linku; (c) grupa z `inviteUrl` otwiera link w nowej karcie z `rel="noopener noreferrer"`.
- `apps/web/src/features/documents/__tests__/documents.spec.ts`: dokument bez pliku jest nieaktywny i ma etykietę `documents.unavailable`.
- Test negatywny: treść aktualności zawierająca HTML (`<b>`, `<script>`) renderuje się jako czysty tekst — brak `v-html` (§5 AGENTS.md).
- Komenda: `npm run test -w @ordynariat/web -- contact news documents`.

**Kryteria akceptacji:**
- [ ] Żaden numer telefonu nie jest wpisany w kodzie ani w `pl.json`.
- [ ] Dokumenty mają realne linki do plików, a brak pliku jest jawnie oznaczony.
- [ ] Widoki `/kontakt`, `/aktualnosci`, `/dokumenty` to trzy niezależne komponenty (`InfoView.vue` nie istnieje w nowym kodzie).
- [ ] Wszystkie linki zewnętrzne mają `rel="noopener noreferrer"`.

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/web -- contact news documents` → wklejony wynik.
- Zrzuty ekranu trzech widoków z danymi z backendu.
- Wklejony wydruk `grep -rn "tel:+" apps/web/src` (oczekiwane: wyłącznie kod budujący link z danych).

**ADR:** ADR-0004 (karty i listy Vuetify), ADR-0005 (cache treści), ADR-0008 (formatowanie dat i liczb przez `Intl`), AGENTS.md §5 (zakaz `v-html`).
**Ryzyka / uwagi:** Numery telefonów i adresy e-mail opiekunów to dane osobowe — nie loguj ich, nie wysyłaj do analityki, nie umieszczaj w seedach poza domeną `example.com` (ADR-0010 pkt 1). Pliki dokumentów muszą przechodzić przez reguły dostępu PocketBase, nie przez publiczne linki.

---

## F-20 — Ustawienia: motyw z `prefers-color-scheme`, duży tekst dla wszystkich elementów, język

**Cel:** ekran ustawień pozwala wybrać motyw (jasny, ciemny, systemowy), skalę tekstu obejmującą KAŻDY element interfejsu oraz język; wybory są zapamiętane i stosowane przed pierwszym renderem.

**Kontekst:** audyt poz. 13: motyw zmienia się wyłącznie ręcznym przełącznikiem (`legacy/pielgrzym-vue/src/stores/prefs.js:16`), w całym `style.css` jest jedna media query (`min-width: 1024px`, `style.css:162`), a `theme-color` w `index.html:8` nie zmienia się z motywem, co daje biały błysk przy starcie. Audyt poz. 12: tryb dużego tekstu skaluje tylko `p`, `.song-line` i `.item-sub` (`style.css:230-231`) — nagłówki, tagi i chipy zostają na 12 px, a niezależny stepper w `SongView.vue:32` gubi się przy wyjściu z widoku. Ustawienia nie mają wzorca w mockupach (`docs/recon/02-stitch-design-spec.md` §6.2).

**Zależy od:** F-01, F-05

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/web/src/features/settings/views/SettingsView.vue` | sekcje: Wygląd, Tekst, Język, Aplikacja |
| utwórz | `apps/web/src/features/settings/stores/prefs.ts` | `theme`, `bigTextScale`, `locale` + zapis do `localStorage` |
| utwórz | `apps/web/src/features/settings/composables/useSystemTheme.ts` | `matchMedia('(prefers-color-scheme: dark)')` z nasłuchem zmian |
| utwórz | `apps/web/src/features/settings/components/ThemeSelector.vue` | wybór: jasny / ciemny / systemowy |
| utwórz | `apps/web/src/features/settings/components/TextScaleSelector.vue` | 100% / 115% / 130% |
| zmień | `apps/web/src/main.ts` | zastosowanie preferencji przed `mount()` (brak migotania motywu) |
| zmień | `packages/ui/src/styles/tokens.css` | wszystkie rozmiary typografii jako `calc(<baza> * var(--utd-font-scale))`, w tym `--utd-font-chip` i `--utd-font-label` |
| utwórz | `apps/web/src/features/settings/composables/useThemeColorMeta.ts` | aktualizacja `<meta name="theme-color">` przy zmianie motywu |

**Jak to zrobić (kroki):**
1. `prefsStore`: stan `{ theme: 'light' | 'dark' | 'system'; bigTextScale: 1 | 1.15 | 1.3; locale: 'pl' }`, zapis pod kluczem `ordynariat:prefs` po każdej zmianie; wartości walidowane zod przy odczycie (uszkodzony wpis → wartości domyślne, bez wyjątku).
2. Przy starcie (`main.ts`, przed `mount()`): odczytaj preferencje, ustaw `document.documentElement.dataset.theme`, `--utd-font-scale` i motyw Vuetify (`useTheme().global.name.value = 'ordynariatDark' | 'ordynariatLight'`). Dzięki temu nie ma migotania jasnego motywu (naprawa błędu z `index.html:8`).
3. Tryb „systemowy”: nasłuchuj `matchMedia('(prefers-color-scheme: dark)')` (`addEventListener('change')`) i przełączaj motyw na żywo; przy wyborze jawnym nasłuch jest wyłączany.
4. Skala tekstu: `--utd-font-scale` mnoży WSZYSTKIE rozmiary typografii — nagłówki, tekst, etykiety, chipy, tagi, przyciski, pola formularzy. Test weryfikuje, że przy 130% chip i tag mają większą wysokość niż przy 100% (naprawa audytu poz. 12).
5. `theme-color`: ustaw `#E6E6E6` dla jasnego i ciemny odpowiednik dla ciemnego motywu; wartość zmienia się razem z motywem (także gdy motyw zmienia się systemowo).
6. Język: selektor z jedną pozycją „polski” (ADR-0008 pkt 8 — nie używamy `navigator.language`); zmiana zapisuje `locale` w preferencjach i wywołuje `i18n.global.locale.value = 'pl'`.
7. Sekcja „Aplikacja”: wersja aplikacji (`__APP_VERSION__` z `vite define`), stan service workera („wersja aktualna”/„dostępna nowa wersja” z P-05), przycisk „Odśwież aplikację”, informacja o trybie offline.
8. Ustawienia nie wymagają zalogowania (trasa publiczna — patrz F-02), więc muszą działać także na ekranie logowania.

**Kontrakt / interfejsy:**
- Klucz `ordynariat:prefs`: `{ theme: 'light' | 'dark' | 'system'; bigTextScale: 1 | 1.15 | 1.3; locale: 'pl' }`.
- `usePrefsStore()` → `{ theme, bigTextScale, locale, setTheme(t), setBigTextScale(s), setLocale(l), applyEarly() }`.
- `--utd-font-scale` (wartość liczbowa) obowiązuje w całym CSS; nowy komponent NIE może używać sztywnych `font-size` w `px` bez mnożenia przez tę zmienną.
- `data-testid`: `settings-theme-light`, `settings-theme-dark`, `settings-theme-system`, `settings-text-scale`, `settings-language`, `settings-app-version`.

**Testy (obowiązkowe):**
- `apps/web/src/features/settings/__tests__/prefs.spec.ts`: (a) wybór „systemowy” przy `prefers-color-scheme: dark` ustawia motyw ciemny; zmiana media query na `light` przełącza motyw bez przeładowania; (b) `bigTextScale = 1.3` ustawia `--utd-font-scale` na 1.3 i po ponownym montażu wartość jest odtwarzana; (c) uszkodzony wpis w `localStorage` nie wywala aplikacji.
- Test regresyjny (audyt poz. 12): przy skali 130% wysokość chipu i tagu jest większa niż przy 100% (asercja na `getBoundingClientRect()` w jsdom z zamockowanym layoutem albo test jednostkowy funkcji skalującej).
- Test negatywny: brak wsparcia `matchMedia` (starsza przeglądarka) → motyw jasny, brak wyjątku.
- Komenda: `npm run test -w @ordynariat/web -- prefs`.

**Kryteria akceptacji:**
- [ ] Zakładka „Ustawienia” jest dostępna bez logowania i działa na ekranie logowania.
- [ ] Motyw systemowy przełącza się na żywo przy zmianie ustawień systemowych.
- [ ] Skala 130% powiększa wszystkie elementy interfejsu, w tym chipy, tagi i przyciski.
- [ ] `theme-color` zmienia się razem z motywem; brak białego błysku przy starcie w trybie ciemnym (nagranie lub zrzut z profilowaniem).

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/web -- prefs` → wklejony wynik.
- Zrzuty ekranu tego samego widoku w czterech wariantach: jasny 100%, ciemny 100%, jasny 130%, ciemny 130%.
- Wklejony fragment `tokens.css` pokazujący `calc()` ze skalą.

**ADR:** ADR-0004 (motyw Vuetify, tryb ciemny), ADR-0008 (język ustawiany jawnie, nie z `navigator.language`), ADR-0005 pkt 7 (brak przesunięć układu — fonty i skala ustalone przed renderem).
**Ryzyka / uwagi:** Powiększanie tekstu nie może powodować poziomego przewijania na 320 px — sprawdź widoki `/plan`, `/spiewnik` i `/zapis`. Nie dodawaj przełącznika języka z wersją angielską — treści z bazy nie są tłumaczone (ADR-0008 pkt 7).

---

## F-21 — Dostępność WCAG 2.1 AA

**Cel:** interfejs spełnia WCAG 2.1 na poziomie AA: widoczny fokus, etykiety pól, poprawne role i `aria` dla zakładek i drawera, pułapka fokusu w modalu, kontrast ≥ 4,5:1, skip-link i respektowanie `prefers-reduced-motion`.

**Kontekst:** audyt poz. 12 wylicza konkretne braki: `.search-input:focus { outline: none }` bez zamiennika (`legacy/pielgrzym-vue/src/style.css:131`), przycisk tylko z ikoną bez etykiety (`MapView.vue:6`), brak `<label>` przy wyszukiwaniu (`SongbookView.vue:6`), zakładki chip bez `role` i `aria-pressed`, stan przekazywany wyłącznie kolorem (`MapView.vue:4-6`), drawer mobilny bez pułapki fokusu, `Esc`, `aria-modal` i roli dialogu (`Drawer.vue:2`, `style.css:75`), brak skip-linku i brak `prefers-reduced-motion`. Audyt poz. 13 dodaje kontrast: białe na `#b9c9d3` (ciemny wariant `--primary-container`, `style.css:217`) daje około 1,7:1 — daleko poniżej wymaganych 4,5:1. Użytkownicy to w większości osoby 30–70 lat, często z pogorszonym wzrokiem (AGENTS.md §1).

**Zależy od:** F-07, F-12, F-15, F-17, F-20

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/web/src/app/layout/SkipLink.vue` | link „Przejdź do treści” jako pierwszy element DOM |
| utwórz | `apps/web/src/app/layout/FocusTrap.ts` | pułapka fokusu dla modali i drawera (`Esc`, powrót fokusu) |
| utwórz | `packages/ui/src/styles/focus.css` | globalny styl `:focus-visible` (obwódka 2 px + offset 2 px) |
| utwórz | `packages/ui/src/styles/motion.css` | reguły `@media (prefers-reduced-motion: reduce)` wyłączające animacje i przewijanie `smooth` |
| zmień | `packages/ui/src/components/AppShell.vue` | `v-navigation-drawer` z `aria-modal`, `Esc`, pułapką fokusu, etykietami ikon |
| zmień | `apps/web/src/features/map/views/MapView.vue` | zakładki warstw z `role="tablist"`/`role="tab"`/`aria-selected` i etykietami ikon |
| zmień | `packages/ui/src/theme.ts` | korekta palety ciemnej pod kątem kontrastu ≥ 4,5:1 |
| zmień | `apps/web/src/locales/pl.json` | klucze `a11y.*` (`a11y.skipToContent`, `a11y.openMenu`, `a11y.closeMenu`, `a11y.mapLayers`) |

**Jak to zrobić (kroki):**
1. Fokus: usuń każdą regułę `outline: none` bez zamiennika i dodaj globalne `:focus-visible { outline: 2px solid var(--utd-color-primary); outline-offset: 2px }`. Sprawdź wszystkie interaktywne elementy, w tym linki w kartach i przyciski w popupach mapy.
2. Etykiety: każde pole formularza ma `<label>` powiązany przez `for/id` albo `aria-label`; każdy przycisk z samą ikoną ma `aria-label` z `pl.json` (nie nazwa ligatury!). To naprawa `MapView.vue:6` i `SongbookView.vue:6`.
3. Zakładki i warstwy: `role="tablist"`, `role="tab"`, `aria-selected`, `aria-controls`, nawigacja strzałkami; stan aktywny nie może być przekazywany wyłącznie kolorem — dodaj podkreślenie lub ikonę.
4. Drawer i modal: rola `dialog`, `aria-modal="true"`, domyślny fokus na pierwszym elemencie, `Esc` zamyka, fokus wraca do elementu wywołującego, tło ma `aria-hidden="true"`. Vuetify `v-dialog` i `v-navigation-drawer temporary` robią część z tego — zweryfikuj i uzupełnij, nie pisz własnego modala od zera.
5. Skip-link: pierwszy element `<body>`, widoczny po fokusie, prowadzi do `#main-content`; `<main id="main-content" tabindex="-1">`.
6. Kontrast: przelicz paletę ciemną i jasną tak, aby każdy tekst miał ≥ 4,5:1 (duży tekst ≥ 3:1), a elementy interaktywne ≥ 3:1 względem tła. Zweryfikuj automatycznie (axe) i ręcznie dla trzech miejsc: chip akordów, przycisk primary, stopka nawigacji.
7. `prefers-reduced-motion`: wyłącz animacje przejść, `scroll-behavior: smooth` i animacje `v-fade-transition`; nie usuwaj informacji zwrotnej, tylko skróć czas do 0.
8. Ustaw `<html lang="pl">` (jest w `index.html`) i dodaj `aria-live="polite"` dla komunikatów o stanie (snackbary, zapis formularza) — użytkownik czytnika ekranu musi usłyszeć „Zapisano”.
9. Dodaj `docs/architecture/dostepnosc.md` z listą sprawdzonych kryteriów WCAG 2.1 AA i wynikiem axe (link do artefaktu CI z T-12).

**Kontrakt / interfejsy:**
- `FocusTrap.attach(element: HTMLElement): () => void` — zwraca funkcję zwalniającą; używana przez `AppShell` i dialogi własne.
- Klasa `.utd-visually-hidden` (standardowy wzorzec `clip-path`), używana dla tekstów tylko dla czytników ekranu.
- Wymóg: każdy przycisk ikonowy ma `aria-label` z klucza w `pl.json`; weryfikowane testem.
- `data-testid`: `a11y-skip-link`, `a11y-main`.

**Testy (obowiązkowe):**
- `tests/e2e/a11y.spec.ts` (T-12): axe-core na trasach `/logowanie`, `/plan`, `/plan/:id`, `/spiewnik`, `/mapa`, `/zapis`, `/ustawienia` — zero naruszeń o wadze `serious` i `critical`.
- Test jednostkowy `apps/web/src/app/layout/__tests__/focusTrap.spec.ts`: (a) `Tab` na ostatnim elemencie przenosi fokus na pierwszy; (b) `Esc` wywołuje zamknięcie i przywraca fokus na element wywołujący.
- Test negatywny: przycisk z samą ikoną bez `aria-label` jest wykrywany przez test skanujący (`apps/web/src/__tests__/icon-buttons.spec.ts`) i powoduje fail.
- Komenda: `npx playwright test tests/e2e/a11y.spec.ts` oraz `npm run test -w @ordynariat/web -- focusTrap`.

**Kryteria akceptacji:**
- [ ] W repozytorium nie ma reguły `outline: none` bez zamiennika `:focus-visible`.
- [ ] Raport axe dla siedmiu tras nie zawiera naruszeń `serious`/`critical` (artefakt CI).
- [ ] Wszystkie teksty mają kontrast ≥ 4,5:1, w tym chipy i przyciski w trybie ciemnym i jasnym.
- [ ] Modal i drawer da się zamknąć klawiszem `Esc`, a fokus wraca na element wywołujący.
- [ ] Nawigacja klawiaturą pozwala przejść całą ścieżkę logowania OTP i zapisu na pielgrzymkę.

**Dowód wykonania (wymagany w PR):**
- `npx playwright test tests/e2e/a11y.spec.ts` → wklejony raport z liczbą przejść i zerem naruszeń krytycznych.
- Zrzut ekranu widocznego fokusu (obwódka) na trzech różnych elementach.
- Zrzut ekranu z narzędzia kontrastu dla pary „biały tekst na `--primary-container`” w obu motywach z podanym wynikiem ≥ 4,5:1.

**ADR:** ADR-0004 (Vuetify dostarcza część zachowań a11y, resztę uzupełniamy), AGENTS.md §1 (odbiorcy 30–70 lat) — brak nowego ADR-a, ale wynik axe jest bramką CI (ADR-0006 pkt 7).
**Ryzyka / uwagi:** Uzasadnienie prawne: dyrektywa (UE) 2019/882 (European Accessibility Act), wdrożona w Polsce ustawą o zapewnianiu spełniania wymagań dostępności niektórych produktów i usług, nakłada na usługi cyfrowe wymagania dostępności dla konsumentów, a WCAG 2.1 AA jest standardem odniesienia; dla instytucji publicznej dochodzi obowiązek dostępności z ustawy o dostępności cyfrowej. **Zakres zastosowania EAA do tej konkretnej usługi wymaga potwierdzenia przez człowieka — AGENTS.md §13 pkt 3.** Nie „naprawiaj” dostępności nakładką CSS ukrywającą problemy — poprawiaj strukturę DOM.

---

## F-22 — i18n: `locales/pl.json`, test brakujących kluczy, pluralizacja PL

**Cel:** wszystkie teksty widoczne dla użytkownika żyją w `pl.json`, test wykrywa brakujące i nieużywane klucze, a liczba mnoga odmienia się poprawnie po polsku (1 pieśń, 2 pieśni, 5 pieśni).

**Kontekst:** warstwa i18n powstaje już w F-01 (ADR-0008 pkt 1-3), a każde zadanie E2 dodaje swoje klucze — to zadanie domyka proces: przenosi pozostałe stringi, dodaje pluralizację i bramkę testową. W prototypie wszystkie teksty są wpisane w szablony na sztywno (np. `legacy/pielgrzym-vue/src/components/TopBar.vue:7-11`, `Drawer.vue:4-23`), `<html lang="pl">` jest na sztywno (`index.html:2`), nie ma `vue-i18n` ani plików locale (audyt poz. 20). ADR-0008 pkt 5 wymaga pluralizacji już w v1, bo poprawianie jej później w 20 miejscach jest drogie, a pkt 6 — formatowania dat i liczb przez `Intl`.

**Zależy od:** F-21

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| zmień | `apps/web/src/locales/pl.json` | komplet kluczy zgrupowanych po obszarze funkcjonalnym |
| zmień | `apps/web/src/i18n/index.ts` | `pluralizationRules` dla języka polskiego, `datetimeFormats`, `numberFormats` |
| utwórz | `tests/unit/i18n/keys.spec.ts` | test brakujących i nieużywanych kluczy (patrz T-13) |
| utwórz | `tests/unit/i18n/plural.spec.ts` | test trzech form liczby mnogiej |
| utwórz | `docs/architecture/i18n.md` | konwencja kluczy i zasady dodawania tekstów |
| zmień | `apps/web/src/**/*.vue` | usunięcie pozostałych tekstów wpisanych na sztywno (placeholder, aria-label, title, alt) |

**Jak to zrobić (kroki):**
1. Ustal konwencję kluczy: `<obszar>.<element>` małymi literami, `camelCase` w obrębie segmentu, obszary: `app`, `common`, `auth`, `plan`, `prayers`, `songbook`, `song`, `map`, `registration`, `account`, `contact`, `news`, `documents`, `settings`, `a11y`, `validation`, `errors`. Nie tworzymy kluczy per ekran, tylko per obszar (ADR-0008 pkt 4).
2. Dodaj `pluralizationRules` dla polskiego: forma 1 dla `n === 1`, forma 2 dla `n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20)`, forma 3 w pozostałych przypadkach. Klucze z liczebnikami zapisuj jako `klucz` + `|` + `klucz_plural` (składnia `vue-i18n`), np. `songbook.count`, `songbook.count_plural`.
3. Daty i liczby: rejestruj `datetimeFormats.pl` (`short`, `long`, `time`) i `numberFormats.pl` (`decimal`, `kilometer`, `fileSize`) i używaj wyłącznie `d()`/`n()` — zakaz `toLocaleDateString('pl-PL')` w komponentach (ADR-0008 pkt 6).
4. Przejdź wszystkie widoki i przenieś pozostałe teksty, w tym `placeholder`, `aria-label`, `title`, teksty `alt` i komunikaty walidacji. Test brakujących kluczy (T-13) musi być zielony.
5. Test brakujących kluczy: dla każdego klucza użytego w `src/**/*.{vue,ts}` sprawdź obecność w `pl.json` (parser `t('...')` i `t("...")`) oraz — w drugą stronę — dla każdego klucza w słowniku sprawdź, czy jest używany. Klucze nieużywane failują tylko wtedy, gdy nie mają prefiksu `__` (świadome rezerwy).
6. Test pluralizacji: `t('songbook.count', 1)` → „1 pieśń”, `t('songbook.count', 2)` → „2 pieśni”, `t('songbook.count', 5)` → „5 pieśni”, `t('songbook.count', 22)` → „22 pieśni”, `t('songbook.count', 25)` → „25 pieśni”.
7. Nie dodawaj języka angielskiego — plik `en.json` bez odbiorcy to praca bez wartości (ADR-0008, alternatywy).

**Kontrakt / interfejsy:**
- `pl.json` jako źródło prawdy dla `apps/web`; `packages/shared/src/locales/pl.json` pozostaje źródłem komunikatów walidacji wspólnych dla obu aplikacji (ADR-0008 pkt 2).
- `i18n.global.t`, `d`, `n` — używane w komponentach przez `useI18n()` z `legacy: false`.
- Konwencja kluczy i zasady opisane w `docs/architecture/i18n.md`.
- `data-testid` nie może zawierać tekstu tłumaczonego — identyfikatory są niezależne od języka.

**Testy (obowiązkowe):**
- `tests/unit/i18n/keys.spec.ts`: (a) brak klucza użytego w kodzie → fail z listą brakujących; (b) klucz w słowniku bez użycia → fail z listą nadmiarowych; (c) klucze z prefiksem `__` są ignorowane.
- `tests/unit/i18n/plural.spec.ts`: pięć przypadków z kroku 6 dla liczebników 1, 2, 5, 22, 25.
- Test negatywny: próba użycia `t('nie.ma.takiego.klucza')` zwraca klucz i test skanujący to wykrywa (nie może przejść po cichu).
- Komenda: `npm run test -w @ordynariat/web -- i18n` oraz `npm run test --workspace @ordynariat/shared -- locales`.

**Kryteria akceptacji:**
- [ ] `npm run test -w @ordynariat/web -- i18n` przechodzi i wykazuje zero brakujących oraz zero nadmiarowych kluczy.
- [ ] W `apps/web/src/**/*.vue` nie ma tekstu widocznego dla użytkownika poza `t(...)` (weryfikacja testem i przeglądem).
- [ ] Polskie formy mnogie działają dla liczebników 1, 2-4, 5+, 22, 25.
- [ ] Daty i liczby są formatowane przez `d()`/`n()`; w kodzie nie ma `toLocaleDateString`.

**Dowód wykonania (wymagany w PR):**
- `npm run test -w @ordynariat/web -- i18n` → wklejony wynik z liczbą kluczy.
- Wklejony fragment `pl.json` (30 pierwszych kluczy) i `pluralizationRules`.
- Wklejony wydruk `grep -rn "toLocaleDateString" apps/web/src` (oczekiwane: brak trafień).

**ADR:** ADR-0008 (tylko polski, i18n przygotowane, pluralizacja, formatowanie przez `Intl`).
**Ryzyka / uwagi:** Test nadmiarowych kluczy może dawać fałszywe alarmy przy kluczach budowanych dynamicznie (`t(`plan.type.${type}`)`) — takie przypadki oznaczaj prefiksem `__` i wypisz w `docs/architecture/i18n.md`. Nie tłumacz treści z bazy danych (ADR-0008 pkt 7).








