# Migracja prototypu `legacy/pielgrzym-vue` → `apps/web`

**Charakter dokumentu:** plan wykonawczy. Każdy etap ma kryterium przejścia i dowód
(polecenie + wynik). **Odbiorca:** junior developer i agenci AI.
**Źródła faktów:** `docs/recon/01-frontend-audit.md` (cytaty w formie `plik:linia`),
`docs/adr/0001..0010`, `AGENTS.md`. **Data:** 2026-10-11.

Zasady nadrzędne tej migracji: `ADR-0004` § 6 („prototyp pozostaje nietknięty, migracja
przyrostowa ekran po ekranie”) oraz `ADR-0007` § 10 (hash-router w `legacy/` zostaje).

---

## 1. Stan wyjściowy

### 1.1 Co dokładnie działa dziś w prototypie

| Obszar | Stan faktyczny (zweryfikowany w audycie) |
| --- | --- |
| Rozmiar | **37 plików źródłowych + 2 ikony PNG** — `src/**`, `public/**`, `*.mjs`, `*.json`, `index.html`, `vite.config.js`, `.env*` (audyt, nagłówek) |
| Stack | vue 3.5.42, vue-router 4.6.4, pinia 4.0.3, leaflet 1.9.4, svguitar 2.6.0, vite 5.4.21 (audyt, nagłówek) |
| Routing | **15 rekordów tras** w jednej tablicy, `createWebHashHistory()`, **zero guardów**, brak catch-all 404, brak `scrollBehavior` (`src/router.js:1,12-30`) |
| Widoki | **10 widoków** w `src/views/` — Plan, Event, Prayer, PrayerDetail, Songbook, Song, Map, SavedPoints, Contact, Info (`InfoView` obsługuje 4 trasy) |
| Komponenty | 4: `TopBar`, `Drawer`, `BottomNav`, `ChordDiagram` |
| Store'y | 2: `library.js` (78 linii), `prefs.js` (33 linie) |
| Dane | **5 zbiorów JSON** w `src/data/`: `songs.json` (5 pieśni, 18 linii tekstu), `plan.json` (1 dzień, 6 wydarzeń), `prayers.json` (5 modlitw), `places.json` (3 punkty), `chords.json` (10 akordów) |
| PWA | `public/manifest.webmanifest` (13 linii) + `public/sw.js` (43 linie) + ikony 192×192 i 512×512; rejestracja SW **tylko w PROD** (`src/main.js:19-20`) |
| Strategia danych | stale-while-revalidate: start synchroniczny z `localStorage` z fallbackiem na bundel, sieć tylko odświeża w tle z limitem **2500 ms** (`src/stores/library.js:11-18,46-62`, `src/api.js:5-18`) |
| Klucze `localStorage` | 5: `pielgrzym:songs`, `pielgrzym:plan`, `pielgrzym:points`, `pielgrzym:favs`, `pielgrzym:prefs` |
| „Testy” | `npm test` = `node check-chords.mjs && node check-mock.mjs` — brak Vitest/Playwright (`package.json:9`) |
| Braki | brak TypeScript, brak lintera/formattera, brak reguł dostępu, brak `pilgrimageId` w danych, XSS w popupach Leaflet (`MapView.vue:44-45,55,63`) |

**Czego prototyp dziś nie robi (istotne dla planu):**

1. Offline nie obejmuje fontów ani ikon — SW pomija żądania cross-origin, a Poppins
   i Material Symbols są ładowane z `fonts.googleapis.com` (`index.html:11-12`,
   `sw.js:21`) → bez sieci ikony renderują się jako tekst ligatur.
2. Cache-first bez rewalidacji dla wszystkiego same-origin (`sw.js:33-38`).
3. Modlitwy, punkty i akordy są importowane bezpośrednio z JSON — nie mają ścieżki
   aktualizacji (`PrayerView.vue:16`, `PrayerDetailView.vue:18`, `ChordDiagram.vue:9`).
4. Odświeżanie „po cichu” nie działa w buildzie produkcyjnym — brak `.env.production`,
   a `allSettled` połyka odrzucone obietnice (`api.js:8`, `library.js:50`).

### 1.2 Prototyp pozostaje uruchamialny i nietknięty

**Przez cały czas migracji `legacy/pielgrzym-vue` jest uruchamialny i niezmieniany.**
To nie jest uprzejmość, tylko zabezpieczenie: dopóki nowy ekran nie ma zielonego testu
E2E, prototyp jest jedynym działającym produktem.

| Zasada | Podstawa |
| --- | --- |
| Nie przenosimy plików przez `git mv` ani nie kopiujemy ich 1:1 — piszemy nowe pliki w TS/Vuetify | nowy stos: TS strict, Vuetify 4, dane z API |
| Nie poprawiamy błędów w `legacy/**` „przy okazji” | `AGENTS.md` § 2.1, § 6 („TYLKO CZYTAĆ, nie rozwijać”) |
| `legacy/pielgrzym-vue` **nie jest** workspace'em — ma własny `npm install` | `ADR-0001`, konsekwencje neutralne |
| Prototyp zostaje w repo do etapu 8 (usunięcie) | `ADR-0004` § 6, ten plan § 4 |
| Uruchomienie referencyjne do porównań: `cd "legacy/pielgrzym-vue" && npm install && npm run dev` | `README.md` § 4.4 |

Uwaga o `legacy/pielgrzym-vue/dist/`: to artefakt buildu obecny w drzewie mimo
`.gitignore:7` (audyt, dług 6). **Nie usuwamy go w trakcie migracji ekranów** —
znika razem z całym `legacy/` w etapie 8.

---

## 2. Zasada migracji przyrostowej

**Jeden ekran = jedno zadanie = osobny Pull Request.** Zakaz „wielkiego przepisania”.

| # | Reguła | Dlaczego |
| --- | --- | --- |
| R1 | Jeden PR przenosi **jeden ekran** (albo jedną warstwę: `packages/shared`, `api-client`) | recenzowalność; możliwość cofnięcia jednego ekranu bez cofania całości |
| R2 | **Test E2E nowego ekranu musi być zielony, zanim stary ekran uznamy za zbędny** | prototyp jest siatką bezpieczeństwa; bez testu nie ma dowodu parytetu |
| R3 | Nowy ekran korzysta **wyłącznie** z `packages/api-client` i `packages/shared` | zakaz `fetch`/`pb.collection(...)` w komponencie (`AGENTS.md` § 6) |
| R4 | Dane przychodzą z backendu; **żaden plik z `legacy/pielgrzym-vue/src/data/` nie jest importowany** w `apps/web` | wyjątek: `chords.json` (§ 6) |
| R5 | Każdy tekst widoczny dla użytkownika przez `t('klucz')` | `ADR-0008` § 3; ekstrakcja tekstów po fakcie jest najdroższa |
| R6 | Każdy element interaktywny z `data-testid` | `ADR-0006` § 4 (selektory E2E nie zależą od CSS) |
| R7 | Widok ładowany leniwie (`() => import(...)`) poza ekranem startowym | `AGENTS.md` § 8.4 |
| R8 | Migracja jest **wstrzymywalna** po każdym etapie — prototyp działa dalej | brak „big bang”; brak okna, w którym nic nie działa |

### 2.1 Definicja „ekran zmigrowany” (bramka każdego ekranu)

| Kryterium | Dowód |
| --- | --- |
| Trasa w trybie history, z `meta` i tytułem dokumentu | wpis w `apps/web/src/app/router/index.ts` + test E2E wchodzący bezpośrednio na adres |
| Widok w `apps/web/src/features/<obszar>/views/` | ścieżka pliku w PR-ze |
| Dane z `packages/api-client` przez store/composable | brak importów z `src/data/*.json`; test jednostkowy repozytorium z MSW |
| Stany: ładowanie / brak danych / błąd / offline | testy jednostkowe + zrzut ekranu w PR-ze |
| Teksty przez i18n | brak literałów w szablonie w `git diff` |
| Test E2E ścieżki głównej + deep link + odświeżenie | `npx playwright test "tests/e2e/<ekran>.spec.ts"` → zielone |
| Brak naruszeń a11y (serious/critical) | `axe-core` w tym samym teście E2E |
| Brak heksów i `!important` w komponencie | `grep -rnE "#[0-9a-fA-F]{3,8}\|!important" apps/web/src` → 0 trafień |

---

## 3. Tabela mapowania plików

Rozszerzenie tabeli „Mapa migracji do nowej struktury” z audytu
(`docs/recon/01-frontend-audit.md`, sekcja o tej samej nazwie).
Ścieżki docelowe są zgodne z `ADR-0001` (struktura), `ADR-0004` § 4 (co eksportuje
`packages/ui`), `ADR-0007` (routing i dwa frontendy) i `AGENTS.md` § 6.

| obecnie (`legacy/pielgrzym-vue/…`) | docelowo | co się zmienia |
| --- | --- | --- |
| `index.html`, `vite.config.js` | `apps/web/index.html`, `apps/web/vite.config.ts` | Vite 7 + Vuetify 4 + TS; `base: '/'`; `vite-plugin-pwa` zamiast ręcznego `public/sw.js`; Poppins self-hostowany z `font-display: swap` zamiast Google Fonts |
| `src/main.js` | `apps/web/src/main.ts` | init Vuetify + Pinia + router + i18n + `packages/api-client`; bez `library.refresh()` na starcie |
| `src/App.vue` | `apps/web/src/app/App.vue` | shell na `v-app`/`v-app-bar`/`v-navigation-drawer`/`v-bottom-navigation`; jedno źródło pozycji menu dla mobile i desktop |
| `src/router.js` | `apps/web/src/app/router/index.ts` | `createWebHistory(import.meta.env.BASE_URL)`, trasy per feature, lazy import, guardy (sesja + kontekst pielgrzymki), catch-all 404, `scrollBehavior` |
| `src/components/TopBar.vue` | `apps/web/src/app/layout/AppTopBar.vue` | komponenty Vuetify; klasy `utd-*` zamiast `.top`/`.bottom` (kolizja z Vuetify — `ADR-0004`, konsekwencje neutralne) |
| `src/components/Drawer.vue` | `apps/web/src/app/layout/AppDrawer.vue` | `v-navigation-drawer` z pułapką fokusu, `Esc` i `aria-modal`; „Wyloguj” **nie kasuje** już wszystkich kluczy `pielgrzym:*` (audyt, dług 19) |
| `src/components/BottomNav.vue` | `apps/web/src/app/layout/AppBottomNav.vue` | ujednolicona informacja architektury: drawer i dolna nawigacja mają ten sam zestaw pozycji (audyt, dług 10) |
| `src/components/ChordDiagram.vue` | `packages/ui/src/components/ChordDiagram.vue` (użycie w `apps/web/src/features/songbook/`) | `ADR-0004` § 4 wymienia `ChordDiagram` wśród komponentów `packages/ui`; kolor z tokenu motywu, nie `#35444C` (`ChordDiagram.vue:22`) |
| `src/views/PlanView.vue`, `EventView.vue` | `apps/web/src/features/plan/{views,components}/` | dane z kolekcji `days`/`events` przez `api-client`; rozbicie `day` na datę ISO + numer dnia, `time`/`end` na pola czasu; realny eksport PDF zamiast `window.print()` (`PlanView.vue:16,26`) |
| `src/views/PrayerView.vue`, `PrayerDetailView.vue` | `apps/web/src/features/prayers/` | kolekcja `prayers` zamiast importu JSON; likwidacja duplikatu `/modlitwa` = `/duch`; treść jako markdown z sanitizacją |
| `src/views/SongbookView.vue`, `SongView.vue` | `apps/web/src/features/songbook/` | filtr w composable/store; stepper rozmiaru czcionki spięty z trybem dużego tekstu; klucz cache po `updated_at` |
| `src/views/MapView.vue`, `SavedPointsView.vue` | `apps/web/src/features/map/` | Leaflet w komponencie + composable; **koniec składania HTML w popupach** (XSS, `MapView.vue:44-45,55,63`); potwierdzenie usunięcia punktu; `dist` jako liczba + jednostka |
| `src/views/ContactView.vue` | `apps/web/src/features/contact/` | dane kontaktowe z backendu — koniec `tel:+48000000000` (`ContactView.vue:6,10,15,19`) |
| `src/views/InfoView.vue` | `apps/web/src/features/info/` + `apps/web/src/features/settings/` | rozbicie jednego komponentu na 4 niezależne trasy; `/ustawienia` = motyw + duży tekst + język; koniec fikcyjnego profilu (`InfoView.vue:7`) |
| `src/stores/library.js` | `apps/web/src/features/*/stores/` + `packages/api-client/` | IndexedDB/Workbox zamiast całych tablic w `localStorage`; wersjonowanie schematu; jawny stan ładowania i błędu; koniec porównywania `JSON.stringify` całych zbiorów (`library.js:26`) |
| `src/stores/prefs.js` | `apps/web/src/features/settings/stores/prefs.ts` | motyw przez Vuetify theme + `prefers-color-scheme`; duży tekst jako skala typografii obejmująca też tagi i chipy 12 px |
| `src/api.js` | `packages/api-client/src/http.ts` (+ SDK PocketBase) | zachowany twardy limit czasu (2500 ms → **3 s**, `AGENTS.md` § 8.4), dodane: retry, jawny stan błędu, brak cichego `allSettled` |
| `src/style.css` (tokeny) | `packages/ui/src/styles/tokens.css` + `packages/ui/src/styles/settings.scss` + theme | **usunięte** `border-radius: 0 !important`; dodany brakujący token `--error`; 7 twardych heksów → tokeny motywu |
| `src/data/songs.json` | `apps/api/seed/songs.json` → kolekcja `songs` | dodane `pilgrimageId`, `slug` (stabilny identyfikator w adresie) i `updatedAt` |
| `src/data/prayers.json` | `apps/api/seed/prayers.json` → kolekcja `prayers` | zachowany `legacyId` do przemapowania ulubionych użytkowników (§ 7, ryzyko 2) |
| `src/data/plan.json` | `apps/api/seed/plan.json` → kolekcje `days` + `events` | `day` jako etykieta → data ISO + numer dnia; godziny jako pola czasu |
| `src/data/places.json` | `apps/api/seed/places.json` → kolekcja `places` | `dist` („2,4 km”) → liczba + jednostka |
| `src/data/chords.json` | `apps/web/src/features/songbook/data/chords.json` | **bez zmian** — zostaje po stronie klienta (§ 6) |
| `public/manifest.webmanifest`, `public/sw.js` | generowane przez `vite-plugin-pwa`/Workbox w `apps/web/vite.config.ts` | precache assetów **i fontów**, `NetworkFirst` z timeoutem 3 s dla konfiguracji, `NetworkOnly` dla auth i zapisów, `registerType: 'prompt'`, `theme_color` z `media` |
| `public/icons/*`, `scripts/gen-icons.mjs` | `apps/web/public/icons/`, `scripts/gen-icons.mjs` | dodana ikona 180×180 dla iOS i wariant monochrome (audyt, dług 7) |
| `.env.development`, `.env.example` | `.env.example` (root) + `apps/web/.env.example` | `VITE_API_URL` → `VITE_PB_URL` (zgodnie z `.env.example` w repo); przykład wersjonowany zamiast ignorowanego `.env.*` |
| `mock-server.mjs`, `check-mock.mjs` | — (nie przenosimy) | zastąpione przez PocketBase w compose; w testach mockuje MSW (§ 5) |
| `check-chords.mjs` | `apps/web/src/features/songbook/__tests__/chords.spec.ts` | ten sam niezmiennik („każdy akord z pieśni ma wpis w słowniku”) jako test Vitest |
| `package.json` (prototyp) | zostaje w `legacy/pielgrzym-vue/` | nie jest workspace'em (`ADR-0001`); archiwum referencyjne do etapu 8 |
| `dist/` | — (usuwane razem z `legacy/` w etapie 8) | artefakt buildu, ignorowany przez git |
| — (brak odpowiednika) | `apps/admin/src/features/`, `packages/shared/`, `packages/api-client/`, `apps/api/hooks/`, `infra/docker/` | nowe obszary: panel organizatora, typy + zod, typowany klient, hooki OTP, compose |

---

## 4. Kolejność migracji — 8 etapów z bramkami

Każdy etap kończy się **dowodem**: poleceniem i jego wynikiem wklejonym do issue.
Bramka nieprzechodząca = etap niewykonany (`AGENTS.md` § 2.3).

### Etap 1 — szkielet `apps/web` renderuje pusty shell

| | |
| --- | --- |
| Zakres | `apps/web/package.json` (nazwa `@ordynariat/web`), `vite.config.ts` (Vite 7, Vuetify 4 `autoImport`, TS strict), `tsconfig.json`, `index.html`, `src/main.ts`, `src/app/App.vue`, `src/app/router/index.ts`, `src/locales/pl.json`, motyw w `packages/ui/src/theme.ts` |
| Zadania | `F-01` (szkielet + wymuszony upgrade Vite 7 — `ADR-0004`), `S1` (root config) |
| Kryterium przejścia | `npm run dev` → <http://localhost:5173> odpowiada 200 i renderuje pusty shell z `v-app-bar`; `npm run typecheck` i `npm run build` przechodzą; initial JS < 250 kB gzip (`AGENTS.md` § 8.4); test E2E „shell się ładuje” zielony; `grep -rn "border-radius" packages/ui` → tylko zmienna SASS |

### Etap 2 — `packages/shared` i `packages/api-client` gotowe z testami

| | |
| --- | --- |
| Zakres | typy domenowe + walidacja zod, mapowania DTO, stałe, locale; klient PocketBase i typowane repozytoria per kolekcja; `http.ts` z limitem 3 s; MSW w testach |
| Zadania | `T-01..T-18` (strategia testów), `K1` (kontrakt API) |
| Kryterium przejścia | pokrycie **≥ 70% linii** dla `packages/shared` (`ADR-0006` § 6); testy kontraktowe z MSW zielone; `packages/shared` ma **zero** zależności od Vue (`AGENTS.md` § 6); `npm run test` zielone bez Dockera |

### Etap 3 — logowanie OTP działa

| | |
| --- | --- |
| Zakres | kolekcja auth z `otp.enabled = true`, hook wysyłki e-maila (nie blokuje odpowiedzi HTTP), ekran logowania, przechowywanie tokenu w `localStorage`, odtwarzanie stanu „kod wysłany” po odświeżeniu, guardy tras |
| Zadania | `A-01..A-12` (`ADR-0003`), `B-*` (backend), `R-01..R-12` (RODO) |
| Kryterium przejścia | E2E: podanie e-maila → kod z atrapy `Mailer` → `auth-with-otp` → wejście na trasę chronioną. Testy jednostkowe: kod ważny 15 min, **ponowne żądanie nie unieważnia poprzedniego kodu**, limity 60 s / 5 na godzinę / 5 prób, odpowiedź `request-otp` identyczna dla istniejącego i nieistniejącego adresu (brak enumeracji). Wszystkie kontenery mają `TZ=UTC` — dowód: `docker compose exec api printenv TZ` → `UTC` |

### Etap 4 — pierwszy ekran na danych z backendu: **śpiewnik**

Śpiewnik jest pierwszy, bo ma najprostszy model danych (lista + filtr + szczegóły)
i nie zależy od planu, mapy ani geolokalizacji.

| | |
| --- | --- |
| Zakres | `apps/web/src/features/songbook/` — `SongbookView`, `SongView`, filtr, `ChordDiagram` z `packages/ui`, `chords.json` po stronie klienta, trasy `/spiewnik` i `/spiewnik/:slug` |
| Zadania | `F-*` (ekran), `K1`/`B-*` (kolekcja `songs` + seed), `P-*` (cache w tle) |
| Kryterium przejścia | E2E: lista pieśni z backendu, filtr po tytule/kategorii/pierwszej linii, wejście w pieśń, diagramy akordów, **odświeżenie deep linku `/spiewnik/<slug>`** bez 404, brak wyników → komunikat; test jednostkowy `chords.spec.ts` (odpowiednik `check-chords.mjs`); `grep -rn "legacy/pielgrzym-vue/src/data" apps/web` → 0 trafień; brak naruszeń a11y serious/critical |

### Etap 5 — pozostałe ekrany

| | |
| --- | --- |
| Zakres | plan + szczegóły wydarzenia, modlitwy, mapa + zapisane punkty, kontakt, informacje, ustawienia/profil; ujednolicona nawigacja; kontekst pielgrzymki w store i `localStorage` (`ADR-0007` § 8) |
| Zadania | `F-*` per ekran (osobny PR na ekran — § 2 R1) |
| Kryterium przejścia | **parytet tras**: każda trasa produkcyjna z tabeli routingu audytu ma odpowiednik (14 tras, bez przekierowania `/` → `/plan`); każdy ekran spełnia § 2.1; brak importów z `legacy/**`; widok 404 dla nieznanej trasy (`ADR-0007` § 9). Decyzja o przekierowaniach ze starych adresów z `#` należy do zadania `F-02` (`ADR-0007` § 10) — **nie jest warunkiem tego etapu** |

### Etap 6 — PWA i tryb offline

| | |
| --- | --- |
| Zakres | `vite-plugin-pwa` (Workbox): precache app shell **wraz z fontami i ikonami**, `NetworkFirst` 3 s dla danych konfiguracyjnych, `CacheFirst` dla niezmiennych treści, `NetworkOnly` dla auth i zapisów, kolejka zapisów offline w IndexedDB, wskaźnik online/offline i „dane mogą być nieaktualne od HH:MM”, pasek „Dostępna nowa wersja” |
| Zadania | `P-01..P-10` (`ADR-0005`) |
| Kryterium przejścia | E2E offline: aplikacja otwiera się bez sieci, treści z cache, **fonty i ikony renderują się poprawnie offline** (dowód: brak żądań do `fonts.googleapis.com`); test „offline → online” dla kolejki zapisów; Lighthouse: LCP < 2,5 s, CLS < 0,1, initial JS < 250 kB gzip; brak dwóch service workerów w jednym scope (§ 5); `registerType: 'prompt'` potwierdzony testem |

### Etap 7 — dostępność

| | |
| --- | --- |
| Zakres | kontrast AA (także w trybie ciemnym — dziś białe na `#b9c9d3` daje ~1,7:1), widoczny fokus (`.search-input:focus { outline: none }` bez zamiennika), `<label>` przy wyszukiwaniu, etykiety dla przycisków z samą ikoną, zakładki z `role`/`aria-pressed`, pułapka fokusu i `aria-modal` w drawerze, skip-link, `prefers-reduced-motion`, skalowanie dużego tekstu także dla tagów i chipów 12 px |
| Zadania | `T-*` (axe w E2E), `F-*` (poprawki per ekran) |
| Kryterium przejścia | `axe-core` w Playwright: **0 naruszeń serious i critical** na każdej trasie; ręczny test klawiaturą (Tab/Shift+Tab/Esc) dla drawera i formularzy; kontrast mierzony dla trybu jasnego i ciemnego; `<html lang="pl">` ustawiane raz, `document.title` zmienia się per trasa |

### Etap 8 — usunięcie `legacy/`

| | |
| --- | --- |
| Zakres | jeden PR: `git rm -r legacy/pielgrzym-vue`, aktualizacja `README.md`, `AGENTS.md` § 6 i § 14, `CONTRIBUTING.md` § 3.6, `docs/migracja/README.md` (status: zakończona) |
| Zadania | zadanie domykające migrację + osobne zadanie dla ZIP-a (§ 9) |
| Kryterium przejścia | wszystkie warunki z § 8 spełnione; `grep -rn "legacy/pielgrzym-vue" apps packages tests infra scripts` → 0 trafień; PR przechodzi pełne CI; ⛔ usunięcie i push wymagają **wyraźnej zgody człowieka** (`AGENTS.md` § 3) |

---

## 5. Czego NIE przenosimy

| Element | Dlaczego nie przenosimy | Co zamiast tego |
| --- | --- | --- |
| `mock-server.mjs` (21 linii, port 3000, CORS `*`, serwuje 2 pliki JSON, inaczej 404) | To atrapa API na czas prototypu; nie ma uwierzytelniania, reguł dostępu, paginacji, wielu pielgrzymek ani zapisu. Utrzymywanie go oznacza drugi, rozjeżdżający się kontrakt API | PocketBase w `docker compose` (`ADR-0002`, `ADR-0009`); w testach jednostkowych i komponentowych — MSW (`ADR-0006`, poziom 3) |
| `check-mock.mjs` (22 linie, sprawdza status/CORS/kształt 1:1 przez `deepEqual`) | Testuje mock, nie system. Po zastąpieniu mocka przez PocketBase nie ma czego testować; „kształt 1:1 z lokalnym JSON” to nie kontrakt | Testy kontraktowe `api-client` z MSW + testy integracyjne przeciwko PocketBase w kontenerze (`ADR-0006`, poziom 2) |
| `public/sw.js` (43 linie, ręczna wersja `pielgrzym-v2`, precache bez assetów buildu, cache-first bez TTL) | **Dwa service workery w jednym scope to konflikt**: rejestracje nadpisują się wzajemnie, a stary SW potrafi serwować stare assety mimo nowego buildu. Workbox generuje precache manifest z hashami, których ręczny SW nie zna | `vite-plugin-pwa` z Workbox (`ADR-0005` § 1-5); ⛔ przy testach nowej aplikacji na tym samym origin najpierw wyrejestruj stary SW |
| `dist/` (`index.html`, JS, CSS, chunk svguitar, `sw.js`, ikony) | Artefakt buildu, ignorowany przez `.gitignore:7`, ale obecny w drzewie. Serwowanie starego builda „z ręki” wskrzesza nieaktualny service worker (audyt, dług 6) | Build generowany przez `npm run build` do `apps/web/dist`; `legacy/pielgrzym-vue/dist` znika razem z `legacy/` w etapie 8 |
| `border-radius: 0 !important` (`src/style.css:16`) | Globalny młot na cały DOM: nadpisuje każdy komponent Vuetify i uniemożliwia świadome odstępstwo (np. okrągłe kropki palców w diagramie chwytu). `ADR-0004` § 2 wskazuje to jako **warunek migracji** | Jedna zmienna SASS: `@use 'vuetify/settings' with ($border-radius-root: 0px)` w `packages/ui/src/styles/settings.scss` |
| `src/style.css` 1:1 (231 linii, 12 tokenów, 11 nadpisań dark) | Przenosimy **wiedzę o designie**, nie plik: brakuje tokenu `--error`, a 7 kolorów jest wpisanych na sztywno w komponentach (`MapView.vue:59,97,110`, `ChordDiagram.vue:22`, `style.css:148,191,198`) | `packages/ui/src/styles/tokens.css` + motyw Vuetify (`ADR-0004` § 1); kolory wyłącznie z tokenów (`AGENTS.md` § 8.3) |
| `index.html` z Google Fonts (Poppins, Material Symbols) | Cross-origin → SW pomija te żądania, więc offline ikony renderują się jako tekst ligatur, a font spada do `sans-serif` (audyt, dług 1) | Fonty self-hostowane w `apps/web/public/fonts` z `font-display: swap` i preloadem, wpisane do precache Workboxa (`ADR-0005` § 1, § 7) |
| Importy JSON bezpośrednio w widokach (`PrayerView.vue:16`, `PrayerDetailView.vue:18`, `ChordDiagram.vue:9`) | Dane z bundla nie mają ścieżki aktualizacji — każda zmiana treści wymaga nowego wydania aplikacji | Repozytoria w `packages/api-client`; wyjątek: `chords.json` (§ 6) |
| Hash routing i brak catch-all (`src/router.js`) | Brzydkie, nieudostępnialne adresy; brak przekierowań, podglądów linków i SEO treści publicznych | `createWebHistory` + fallback SPA w Caddy + widok 404 (`ADR-0007` § 3, 9) |
| `alert()` jako fallback schowka (`PrayerDetailView.vue:31`) i ciche błędy (`SongView.vue:40`, `ContactView.vue:40`) | Komunikat systemowy blokuje aplikację i wygląda jak błąd; brak informacji zwrotnej przy niepowodzeniu | Vuetify `v-snackbar` z jawnym komunikatem sukcesu i błędu |
| Dane-atrapy: `tel:+48000000000` (`ContactView.vue:6,10,15,19`), fikcyjny „Jan Pielgrzym” (`InfoView.vue:7`), dokumenty bez plików (`InfoView.vue:17-20`), `window.print()` jako „PDF” (`PlanView.vue:16,26`) | Nie są funkcją — wyglądają jak funkcja. Wypuszczenie ich do użytkowników to dezinformacja | Realne treści z kolekcji + upload plików w PocketBase; osobne zadania per element |

---

## 6. Co przenosimy bez zmian

| Element | Dlaczego zostaje bez zmian |
| --- | --- |
| `legacy/pielgrzym-vue/src/data/chords.json` (10 akordów: `D G A C e E a d h F`; `barres` niepuste dla `h` i `F`) | To **format wejściowy biblioteki `svguitar`** (`fingers`/`barres`), a nie dane domenowe. Nie ma sensu wkładać go do bazy w tym kształcie — zostaje w bundlu klienta jako dane prezentacyjne (`ADR-0004`, audyt dług 6 → mapa migracji) |
| `legacy/pielgrzym-vue/public/icons/icon-192.png` (192×192, 910 B) i `icon-512.png` (512×512, 3623 B) | Rozmiary zweryfikowane odczytem plików — deklaracje w manifeście są prawdziwe. Ikony przechodzą 1:1 do `apps/web/public/icons/`; dodajemy **nowe** warianty (180×180 dla iOS, monochrome), nie zmieniamy istniejących |
| `legacy/pielgrzym-vue/scripts/gen-icons.mjs` (60 linii, 2024 B, czysty stdlib Node) | Generator działa bez zależności: krzyż na tle `#35444C`, ręczne kodowanie PNG/zlib. Przenosimy do `scripts/` i rozszerzamy o rozmiar 180 i wariant monochrome — zamiast ręcznie rysować ikony |
| Strategia **stale-while-revalidate** (`library.js:11-18,46-62` + `api.js:5-18`) | Sprawdzony wzorzec: pierwszy render nigdy nie czeka na sieć, sieć tylko odświeża w tle z twardym limitem czasu. `ADR-0005` § 3 utrzymuje go jako obowiązujący model warstwy danych — implementacja przenosi się do `packages/api-client` (z IndexedDB zamiast `localStorage` i z jawnym stanem błędu) |
| Niezmienniki designu: `lang="pl"`, font Poppins, `border-radius: 0`, paleta `primary #35444C` / `background #E6E6E6` | Tożsamość instytucjonalna — `AGENTS.md` § 8.3 i `docs/reference/design-ordynariat-portal.md` |
| Treść merytoryczna: 5 pieśni (18 linii tekstu z akordami), 5 modlitw, 1 dzień planu z 6 wydarzeniami, 3 punkty mapy | Treść jest wartością projektu. Przenosimy ją jako **seed** do kolekcji, z zachowaniem sensu; dane kontaktowe i osobowe w seedach muszą być fikcyjne (`ADR-0010` § 1) — obecne `tel:+48000000000` jest placeholderem, nie „prawie prawdziwym” numerem |

---

## 7. Ryzyka migracji

| # | Ryzyko | Wpływ | Mitygacja |
| --- | --- | --- | --- |
| 1 | **Rozjazd danych między starym i nowym cache** u użytkowników (stare klucze `pielgrzym:*` nie pasują do nowego schematu) | użytkownik widzi nieaktualne lub zdublowane dane, „dziwne” stany list | Wersjonowanie kluczy: nowa przestrzeń `utd:v1:*` (IndexedDB: baza `utd-queue`) — `ADR-0005` § 3. Jednorazowa, idempotentna migracja przy starcie: odczyt starego klucza → walidacja **zod** → zapis pod nowym kluczem → usunięcie starego **dopiero po udanym zapisie**. Test jednostkowy na zamrożonych, prawdziwych kształtach z prototypu |
| 2 | **Utrata ulubionych i zapisanych punktów** (`pielgrzym:favs`, `pielgrzym:points`) po zmianie identyfikatorów rekordów | utrata danych, których użytkownik nie odtworzy ręcznie | Zachowanie `legacyId` w kolekcjach `prayers` i `places` oraz mapowanie `legacyId → id` w migracji cache. Punkty są danymi czysto lokalnymi — przenosimy je w całości; ulubione przemapowujemy, a nierozpoznane wpisy raportujemy w logu (bez danych osobowych) |
| 3 | **Dwa service workery** na jednym origin (stary `sw.js` + Workbox) | użytkownik dostaje mieszankę starej i nowej aplikacji; trudne do zdiagnozowania | Workbox rejestrujemy dopiero po wyrejestrowaniu starego SW i wyczyszczeniu cache; test E2E sprawdzający, że w scope jest dokładnie jedna rejestracja; nowa aplikacja startuje na innym porcie w dev, żeby nie kolidować z prototypem (`ADR-0005`, konsekwencje negatywne) |
| 4 | **Różnice wizualne** między ręcznym CSS a Vuetify (Material Design jako domyślny język) | aplikacja „wygląda jak inne”, traci charakter instytucjonalny; regresje gęstości i skali | Motyw z `packages/ui` (radius 0 z SASS, Poppins, ograniczona paleta), porównanie każdego ekranu z mockupem z `docs/reference/stitch-mockups/` i ze starym ekranem; zrzuty „przed/po” wymagane w PR-ze (§ 6.2 `CONTRIBUTING.md`) |
| 5 | **Regresja dostępności** (audyt wskazuje 12 konkretnych luk: brak fokusu, brak etykiet, drawer bez pułapki fokusu, kontrast 1,7:1 w dark) | dla instytucji publicznej ryzyko prawne (EAA/WCAG 2.2 AA) i realna bariera dla użytkowników 30–70 lat | Bramka etapu 7: `axe-core` 0 naruszeń serious/critical na każdej trasie + ręczny test klawiaturą + pomiar kontrastu w obu motywach. Test a11y jest częścią PR-a ekranu, nie osobnym zadaniem „na koniec” |
| 6 | **Migracja na history routing i stare linki z `#`** (`/#/spiewnik/barka` → `/spiewnik/barka`) | zapisane i wysłane SMS-em linki przestają działać | `ADR-0007` § 10: decyzja o przekierowaniach należy do zadania `F-02` i zależy od tego, czy ktoś ma zapisane stare adresy. Do rozstrzygnięcia: mapa 15 starych tras i przekierowanie realizowane guardem dla adresów z `#`. Do tego czasu nieznany adres trafia na widok 404 (nie na ciche `/`) |
| 7 | **Podwójne utrzymywanie dwóch frontendów** przez cały okres migracji | podwójna praca przy każdej zmianie treści; pokusa „szybkiej poprawki w legacy” | Świadoma decyzja: `legacy/` jest **zamrożone** (`AGENTS.md` § 6). Zmiany treści idą do backendu, nie do prototypu. Etapy 4–5 mają z góry ustaloną kolejność ekranów, więc okres podwójnego utrzymania jest skończony i widoczny w issue |
| 8 | **Zmiana modelu danych** (`day` jako etykieta → data ISO; `time`/`end` jako stringi → pola czasu; `dist` jako tekst → liczba + jednostka; brak `pilgrimageId`) | błędne sortowanie planu, złe godziny, rozjazd między seedem a produkcją | Zmiana modelu jest **osobnym zadaniem z migracją** (`ADR-0002` § 3, `ADR-0009` § 8): najpierw dodaj pole, potem wypełnij, dopiero w kolejnym wydaniu usuwaj stare. Test migracji na pustej bazie jest obowiązkowy (`ADR-0006` § 8) |
| 9 | **Utrata sesji i stanu „zalogowany”** przy zmianie mechanizmu logowania (prototyp nie ma prawdziwego logowania — „Wyloguj” tylko czyści `pielgrzym:*`) | użytkownik musi przejść logowanie OTP, którego nie zna; użytkownik bez e-maila nie wejdzie | Ekran logowania z jasną instrukcją i informacją „sprawdź folder spam”; sesja 30 dni i „zapamiętaj to urządzenie” (`ADR-0003`, konsekwencje negatywne). Użytkownik bez e-maila: organizator dodaje go do listy bez konta |
| 10 | **Regresja wydajności i rozmiaru** (Vuetify ~100 kB gzip vs ręczny CSS ~11 kB) | na słabej sieci w trasie dłuższy start aplikacji | Lazy-loading widoków (`AGENTS.md` § 8.4), `autoImport` w `vite-plugin-vuetify`, budżet initial JS < 250 kB gzip pilnowany w CI (`ADR-0005` § 7, `ADR-0009` § 1) |
| 11 | **Przeniesienie XSS z popupów Leaflet** (dziś dane statyczne, po podłączeniu backendu — stored XSS) | przejęcie sesji użytkownika po dodaniu treści przez organizatora | Popupy budowane z węzłów tekstowych / `textContent`, nigdy przez interpolację HTML; brak `v-html` na treści z bazy; test jednostkowy z treścią zawierającą `<script>` i cudzysłowy |
| 12 | **Rozjazd treści między seedem a danymi produkcyjnymi** (organizator edytuje treści w panelu, seed nadpisuje je przy starcie) | utrata pracy organizatora | Seed **idempotentny** (`ADR-0002` § 5): wstawia brakujące rekordy, nigdy nie nadpisuje istniejących; uruchamiany wyłącznie ręcznie (`npm run pb:seed`), nigdy w entrypoincie kontenera |

---

## 8. Definicja zakończenia migracji

`legacy/` można usunąć **tylko** wtedy, gdy wszystkie poniższe warunki są spełnione
i udowodnione w issue. Każdy warunek ma dowód — polecenie i wynik.

| # | Warunek | Dowód |
| --- | --- | --- |
| 1 | Wszystkie ekrany przeniesione: każda z 14 tras produkcyjnych z audytu ma odpowiednik w `apps/web` + widok 404 dla nieznanej trasy | tabela mapowania (§ 3) z zaznaczonymi wierszami „zmigrowany” + `grep` po `router/index.ts` |
| 2 | Testy E2E zielone dla wszystkich ekranów (Chromium + WebKit mobile) | `npx playwright test` → wszystkie testy passed (wklejony wynik) |
| 3 | PWA działa offline, **w tym fonty i ikony** | test E2E offline zielony; w logu brak żądań do `fonts.googleapis.com`; `npx playwright test "tests/e2e/offline.spec.ts"` |
| 4 | Dostępność na poziomie AA, bez naruszeń serious/critical | raport `axe-core` z E2E dla każdej trasy; ręczny test klawiaturą |
| 5 | Budżety wydajnościowe spełnione (initial JS < 250 kB gzip, LCP < 2,5 s, CLS < 0,1) | wynik joba `lighthouse` w CI (`ADR-0009` § 1) |
| 6 | Brak odwołań do prototypu w kodzie i konfiguracji | `grep -rn "legacy/pielgrzym-vue" apps packages tests infra scripts` → 0 trafień |
| 7 | Migracja cache użytkowników działa i jest pokryta testami (ulubione, punkty, preferencje) | testy jednostkowe migracji na starych kluczach `pielgrzym:*`; scenariusz E2E „start z danymi z prototypu” |
| 8 | Brak „młota” i twardych kolorów poza tokenami | `grep -rn "!important" apps packages` → 0; `grep -rnE "#[0-9a-fA-F]{3,8}" apps/web/src` → 0 (poza `packages/ui/src/styles/`) |
| 9 | Dokumentacja zaktualizowana w **tym samym PR-ze**, który usuwa `legacy/` | `README.md` (stan projektu, sekcja 4.4), `AGENTS.md` § 6 i § 14, `CONTRIBUTING.md` § 3.6, ten dokument (status: „migracja zakończona”) |
| 10 | Los pliku ZIP rozstrzygnięty (§ 9) | osobne zadanie zamknięte z dowodem |
| 11 | Pełne CI zielone na PR-ze usuwającym `legacy/` i zgoda człowieka na push | wynik CI + `AGENTS.md` § 3 |

⛔ Usunięcie `legacy/` jest operacją na GitHubie (push + PR) i wymaga **osobnej,
wyraźnej zgody człowieka** (`AGENTS.md` § 3). Samo usunięcie kodu jest odwracalne
w historii gita — dlatego nie wymaga przepisania historii.

---

## 9. Los pliku ZIP z mockupami Stitch

### 9.1 Stan faktyczny

| Fakt | Wartość |
| --- | --- |
| Plik | `legacy/stitch_cyfrowy_przewodnik_pielgrzyma.zip` |
| Rozmiar | **6 988 606 B** (~6,66 MiB / 6,99 MB) |
| Data pliku | 2026-09-10 |
| Zawartość w repo | rozpakowana do `docs/reference/stitch-mockups/` — **13 katalogów**, w tym 12 z `code.html`, 11 z `screen.png` i `ecclesiastical_order/DESIGN.md` |
| Duplikat | `docs/reference/stitch-mockups/design.md` jest identyczny bajtowo z `docs/reference/design-ordynariat-portal.md` (SHA-256 `31036c8075e371cf…`, recon 02) |
| Weryfikacja przeniesienia | 12/12 plików `code.html` ma **identyczny SHA-256** jak przed przeniesieniem do `docs/reference/` (recon 02, tabela ścieżek) |

**Wniosek: ZIP jest redundantny.** Każdy plik, który zawiera, istnieje w repozytorium
w wersji zweryfikowanej sumą kontrolną. Trzymanie 6,7 MiB binarium w repo zwiększa czas
klonowania i rozmiar kopii dla każdej osoby i każdego agenta — bez żadnej wartości.

### 9.2 Propozycja (osobne zadanie, **nie** w PR-ach migracyjnych)

**Krok 1 — potwierdź zawartość (tylko odczyt):**

```bash
tar -tf "legacy/stitch_cyfrowy_przewodnik_pielgrzyma.zip" > /tmp/zip-lista.txt
wc -l /tmp/zip-lista.txt
```

```powershell
tar -tf "legacy/stitch_cyfrowy_przewodnik_pielgrzyma.zip" | Out-File -Encoding utf8 "$env:TEMP\zip-lista.txt"
(Get-Content "$env:TEMP\zip-lista.txt").Count
```

**Krok 2 — usuń plik z bieżącego stanu repo (osobny commit, osobny PR):**

```bash
git rm "legacy/stitch_cyfrowy_przewodnik_pielgrzyma.zip"
git commit -m "chore(repo): drop redundant stitch mockups archive"
```

To polecenie usuwa plik z **bieżącego** stanu. **Nie zmniejsza rozmiaru historii** —
6,7 MiB pozostaje w historii gita na zawsze, dopóki historia nie zostanie przepisana.

### 9.3 Przepisanie historii — opcja, nie obowiązek

Jeśli rozmiar historii zacznie boleć (klonowanie, limity), można usunąć blob z historii:

```bash
git filter-repo --path "legacy/stitch_cyfrowy_przewodnik_pielgrzyma.zip" --invert-paths
```

**Konsekwencje, które trzeba przyjąć świadomie:**

- Wszystkie commity zmieniają hashe → **każdy klon musi zostać pobrany od nowa**;
  otwarte PR-y i gałęzie wymagają odtworzenia.
- Wymaga `git push --force` wszystkich gałęzi i tagów — operacja nieodwracalna,
  ⛔ wymaga wyraźnej zgody człowieka i potwierdzenia z opisem konsekwencji
  (`AGENTS.md` § 3.1, § 3.5).
- Zalecany moment: **etap 8**, razem z usunięciem `legacy/` — jedno przepisanie historii
  na wszystkie niepotrzebne binaria, zamiast dwóch.

**Rekomendacja:** krok 1 + krok 2 (usunięcie z bieżącego stanu) w osobnym zadaniu po
zakończeniu migracji; przepisanie historii traktować jako opcję do decyzji człowieka,
nie jako warunek zakończenia migracji. Uzasadnienie: `AGENTS.md` § 4.3 zakazuje
commitowania plików binarnych > 1 MB bez zgody — ZIP jest w historii **od początku**,
więc jego usunięcie z HEAD realizuje ten zakaz na przyszłość.

---

## 10. Ustalenia przyjęte w tym planie (gdzie źródła milczały)

Te punkty **nie wynikają wprost** z ADR-ów ani z audytu — autor planu przyjął je, żeby
plan był wykonalny bez pytań. Każdy wymaga potwierdzenia przez właściciela zadania
w momencie implementacji:

| # | Ustalenie | Uzasadnienie |
| --- | --- | --- |
| 1 | Nowa przestrzeń kluczy cache: `utd:v1:*` (IndexedDB: `utd-queue`) | Spójne z prefiksem klas `utd-*` (`AGENTS.md` § 8.3) i daje miejsce na wersjonowanie schematu. Nazwa do potwierdzenia w zadaniu migracji cache |
| 2 | Zachowanie `legacyId` w kolekcjach `prayers` i `places` jako pomost dla ulubionych i punktów | Bez tego `pielgrzym:favs` nie da się przemapować; alternatywa (utrata ulubionych) jest nieakceptowalna |
| 3 | Przekierowania starych adresów z `#` — **odroczone do zadania `F-02`**, poza bramkami tego planu | `ADR-0007` § 10 jawnie zostawia tę decyzję zadaniu `F-02` i uzależnia ją od tego, czy ktoś ma zapisane stare adresy |
| 4 | Kryterium „ekran zmigrowany” = trasa + dane z API + E2E + axe + brak heksów/`!important` (§ 2.1) | ADR-y definiują bramki CI, ale nie definiują parytetu pojedynczego ekranu |
| 5 | Fonty self-hostowane w `apps/web/public/fonts` | Wynika z długu nr 1 audytu (offline bez ikon i fontów), ale nie ma ADR-a o fontach; `ADR-0005` § 7 wymaga `font-display: swap` i preloadu |
| 6 | Dodanie ikony 180×180 dla iOS i wariantu monochrome | Audyt, dług 7; brak decyzji w ADR-ach |
| 7 | Test offline w Playwright przez `context.setOffline` | `ADR-0006` wymaga testu pracy offline, nie wskazuje mechanizmu; do potwierdzenia w zadaniach `T-*` |
| 8 | Usunięcie `legacy/` jednym PR-em, razem z aktualizacją `README.md`, `AGENTS.md` i `CONTRIBUTING.md` | Wymóg „brak odwołań do `legacy/`” z § 8 pkt 6 byłby inaczej nieosiągalny (dokumentacja cytuje ścieżkę) |
| 9 | ZIP: usunięcie z HEAD w osobnym zadaniu, przepisanie historii jako opcja (§ 9) | `AGENTS.md` § 3.1, § 3.5 i § 4.3 — operacja nieodwracalna wymaga decyzji człowieka |

---

## Powiązane dokumenty

| Dokument | Czego dotyczy |
| --- | --- |
| `docs/recon/01-frontend-audit.md` | Audyt prototypu — 24 pozycje długu technicznego i mapa migracji (źródło tabeli § 3) |
| `docs/recon/02-stitch-design-spec.md` | Specyfikacja designu z mockupów; weryfikacja przeniesienia plików Stitch (§ 9) |
| `docs/adr/0004-ui-framework-vuetify.md` | Vuetify 4, `AppShell` i komponenty domenowe w `packages/ui`, warunek usunięcia `!important` |
| `docs/adr/0005-pwa-offline-first.md` | Workbox, stale-while-revalidate, kolejka zapisów offline, budżety |
| `docs/adr/0007-routing-history-mode.md` | History mode, `/admin/`, fallback Caddy, decyzja o starych linkach z `#` |
| `docs/adr/0003-auth-email-otp.md` | Kontrakt logowania OTP (etap 3) |
| `docs/adr/0006-strategia-testow.md` | Piramida testów, pokrycie, MSW, Playwright, axe |
| `CONTRIBUTING.md` | Codzienna praca, git flow, Docker, rozwiązywanie problemów |
| `AGENTS.md` | Zasady pracy, zakazy, checklista zakończenia zadania |
