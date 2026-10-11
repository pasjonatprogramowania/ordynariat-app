# 01 — Audyt frontendu (prototyp `legacy/pielgrzym-vue`)

**Data:** 2026-10-11 · **Zakres:** `legacy/pielgrzym-vue/**` — 37 plików źródłowych + 2 ikony PNG: `src/**`, `public/**`, `*.mjs`, `*.json`, `index.html`, `vite.config.js`, `.env*`.
**Metoda:** pełny odczyt plików (read/grep/glob), bez uruchamiania kodu i bez modyfikacji. Wszystkie liczby i ścieżki pochodzą z odczytu; twierdzenia nieudowodnione oznaczono `[inferred]`.
**Uwaga o ścieżkach:** audyt startował, gdy prototyp leżał w `pielgrzym-vue/`; w trakcie audytu został przeniesiony do `legacy/pielgrzym-vue/` (zgodnie z `README.md:72-73`). Zweryfikowano, że to przeniesienie bez zmian treści: wszystkie 37 plików mają identyczną liczbę linii, spot-check (`style.css`, `sw.js`, `router.js`, `chords.json`) identyczny. Cytaty poniżej używają ścieżek **aktualnych**. Równolegle `stitch_*` → `docs/reference/stitch-mockups/`, a `design.md` → `docs/reference/design-ordynariat-portal.md` (47 linii, treść bez zmian).
**Stack (zweryfikowany w `node_modules/*/package.json`):** vue 3.5.42, vue-router 4.6.4, pinia 4.0.3, leaflet 1.9.4, svguitar 2.6.0, vite 5.4.21, @vitejs/plugin-vue 5.2.4.

## Inwentarz plików

| ścieżka (względem repo) | linie | rola |
| --- | --- | --- |
| **`legacy/pielgrzym-vue/`** | | |
| `index.html` | 18 | HTML shell: `lang="pl"`, manifest, theme-color `#35444C`, apple-touch-icon, 2× Google Fonts (Poppins, Material Symbols), `/src/main.js` |
| `package.json` | 22 | deps (leaflet, pinia, svguitar, vue, vue-router), skrypty `dev/build/preview/test`; `test` = 2 skrypty node |
| `vite.config.js` | 3 | `base: './'`, plugin vue — brak aliasów, proxy, build.target |
| `.env.development` | 2 | `VITE_API_URL=http://localhost:3000/api` (tylko dev; brak `.env.production`) |
| `.env.example` | 7 | dokumentacja kontraktu API (`GET /songs`, `GET /plan`) i zasady stale-while-revalidate |
| `mock-server.mjs` | 21 | tymczasowy mock API na :3000: serwuje `songs.json`/`plan.json` 1:1 + CORS `*`, inaczej 404 |
| `check-mock.mjs` | 22 | „test”: spawnuje mock, sprawdza status/CORS/kształt 1:1 i 404 (assert) |
| `check-chords.mjs` | 6 | „test”: każdy akord z `songs.json` musi mieć wpis w `chords.json` |
| **`scripts/`** | | |
| `scripts/gen-icons.mjs` | 60 | generator ikon PWA (192/512) czystym stdlib node: krzyż na tle `#35444C`, ręczny PNG/zlib |
| **`public/`** | | |
| `public/manifest.webmanifest` | 13 | manifest PWA: name/short_name/start_url/scope/display/2 kolory/2 ikony |
| `public/sw.js` | 43 | service worker: precache app-shell, network-first dla nawigacji, cache-first dla reszty same-origin |
| `public/icons/icon-192.png` | — | 192×192 PNG, 910 B (zweryfikowane odczytem obrazu) |
| `public/icons/icon-512.png` | — | 512×512 PNG, 3623 B (zweryfikowane odczytem obrazu) |
| **`src/` (root)** | | |
| `src/main.js` | 20 | bootstrap: pinia → router → mount; `prefs.apply()` + `library.refresh()`; rejestracja SW tylko w PROD |
| `src/App.vue` | 16 | layout shell: TopBar + Drawer (overlay mobile / permanent desktop) + `<main class="wrap">` + BottomNav |
| `src/router.js` | 30 | 15 rekordów tras (hash history), 10 widoków importowanych statycznie, bez guardów i catch-all |
| `src/style.css` | 231 | cały design system: 12 tokenów `:root`, 11 w dark, typografia, komponenty, 1 media query 1024px |
| `src/api.js` | 18 | `fetchRemote(path)`: fetch z AbortController 2500 ms, rzuca gdy brak `VITE_API_URL` |
| **`src/stores/`** | | |
| `src/stores/library.js` | 78 | store danych: `songs/plan/points/favs` z localStorage + fallback bundla, `refresh()` = SWR, save/remove punktów, ulubione |
| `src/stores/prefs.js` | 33 | motyw (`data-theme`) i duży tekst (klasa `big-text`) w `pielgrzym:prefs` |
| **`src/components/`** | | |
| `src/components/TopBar.vue` | 34 | fixed topbar: hamburger (mobile), 5 linków `.top-nav` (desktop), ikona ustawień; tytuł z `meta.title` lub mapy ścieżek |
| `src/components/Drawer.vue` | 45 | „Menu Instytucjonalne”: 5 linków + Wyloguj (czyści `pielgrzym:*` i przeładowuje stronę); tryb `permanent` |
| `src/components/BottomNav.vue` | 22 | fixed dolna nawigacja mobile: Plan, Modlitwa, Śpiewnik, Mapa, Duch |
| `src/components/ChordDiagram.vue` | 33 | diagram chwytu: `svguitar` przez dynamiczny import, fallback = badge z nazwą akordu |
| **`src/views/`** | | |
| `src/views/PlanView.vue` | 28 | plan wg dni: lista wydarzeń, przycisk „Pobierz pełny plan (PDF)” = `window.print()` |
| `src/views/EventView.vue` | 45 | szczegóły wydarzenia: godzina, miejsce, opis, tips, grupy/sektory, kontakt `tel:`, link OSM |
| `src/views/PrayerView.vue` | 18 | Strefa Ducha: cytat dnia + lista modlitw (import `prayers.json` bezpośrednio) |
| `src/views/PrayerDetailView.vue` | 35 | treść modlitwy (`white-space: pre-line`), ulubione, Web Share API z fallbackiem `clipboard`+`alert()` |
| `src/views/SongbookView.vue` | 36 | lista pieśni + filtr po tytule/kategorii/pierwszej linii, chip z pierwszymi 4 akordami |
| `src/views/SongView.vue` | 42 | pieśń: metadane, diagramy unikalnych akordów, linie tekst+akord, kopiuj, lokalny stepper rozmiaru czcionki |
| `src/views/MapView.vue` | 112 | Leaflet (OSM): trasa z `plan.json`, zapisane punkty, geolokalizacja, popupy z „Zapisz punkt”, zakładki chip |
| `src/views/SavedPointsView.vue` | 21 | lista zapisanych punktów: nawiguj OSM + usuń (bez potwierdzenia) |
| `src/views/ContactView.vue` | 42 | kontakt: 4 karty osób (wszystkie `tel:+48000000000`), 3 grupy komunikacyjne z „Dołącz” = kopiowanie nazwy |
| `src/views/InfoView.vue` | 55 | jeden komponent dla 4 tras (`/profil`, `/aktualnosci`, `/dokumenty`, `/ustawienia`) — dane zastępcze hardcoded |
| **`src/data/`** | | |
| `src/data/songs.json` | 25 | 5 pieśni, 18 linii tekstu z akordami; kształt: `{id,title,category,author,tags[],lines[{text,chords}]}` |
| `src/data/plan.json` | 8 | 1 dzień / 6 wydarzeń; `{day,route,events[{id,title,time,end,place,address,lat,lng,desc,tips[],groups[],contact{}}]}` |
| `src/data/prayers.json` | 7 | 5 modlitw; `{id,title,category,sub,text}` (`text` z `\n\n`) |
| `src/data/places.json` | 5 | 3 seed-punkty mapy; `{id,title,dist,lat,lng,desc}` |
| `src/data/chords.json` | 12 | słownik 10 chwytów w formacie wejściowym `svguitar`: `{fingers:[[str,fret]],barres:[{fromString,toString,fret}]}` |
| **poza źródłami (stan zastany)** | | |
| `legacy/pielgrzym-vue/dist/` | — | artefakt buildu (`index.html`, 1× JS, 1× CSS, 1× chunk svguitar, `sw.js`, ikony) — ignorowany przez `.gitignore:7`, ale obecny w drzewie |

## Routing i przepływy

Router: `createWebHashHistory()` (`src/router.js:1,30`), trasy w jednej tablicy (`src/router.js:12-29`), **zero guardów** (brak `beforeEach`/`beforeEnter`), brak `scrollBehavior`, brak trasy catch-all/404.

| ścieżka | widok | props | meta.title | zachowanie |
| --- | --- | --- | --- | --- |
| `/` | — | — | — | `redirect: '/plan'` (`router.js:13`) |
| `/plan` | PlanView | — | — (TopBar: „Plan Pielgrzyma”) | `lib.ensurePlan()` przy montażu (`PlanView.vue:25`) |
| `/plan/:id` | EventView | `props: true` | — | szuka wydarzenia w `plan.flatMap(d=>d.events)` (`EventView.vue:43`); brak trafienia → `.empty` + link do /plan (`EventView.vue:34`) |
| `/modlitwa` | PrayerView | — | — | statyczny `prayers.json` |
| `/modlitwa/:id` | PrayerDetailView | `props: true` | — | brak trafienia → `.empty` (`PrayerDetailView.vue:14`) |
| `/duch` | **PrayerView (ten sam komponent)** | — | `Strefa Ducha` | osobny stan `active`; H1 nadal „Modlitwa” (`PrayerView.vue:3`) |
| `/spiewnik` | SongbookView | — | — | filtr lokalny; brak wyników → komunikat (`SongbookView.vue:18`) |
| `/spiewnik/:id` | SongView | `props: true` | — | brak trafienia → `.empty` (`SongView.vue:20`) |
| `/mapa` | MapView | — | — | Leaflet inicjowany na montażu; `map.remove()` na odmontowaniu (`MapView.vue:104`) |
| `/mapa/punkty` | SavedPointsView | — | — | lista z `lib.points`, pusty stan (`SavedPointsView.vue:14`) |
| `/kontakt` | ContactView | — | — | dane hardcoded |
| `/profil` | InfoView | — | `Profil Pielgrzyma` | gałąź `$route.path === '/profil'` (`InfoView.vue:5`) |
| `/aktualnosci` | InfoView | — | `Aktualności` | 3 wpisy hardcoded (`InfoView.vue:44-48`) |
| `/dokumenty` | InfoView | — | `Dokumenty` | 3 dokumenty bez linków (`InfoView.vue:17-20`) |
| `/ustawienia` | InfoView | — | `Ustawienia` | przełączniki motywu i dużego tekstu (`InfoView.vue:29-32`) |

Przepływy przekrojowe:
- Tytuł w TopBar: `route.meta.title` → mapa pierwszego segmentu ścieżki (`titles` w `TopBar.vue:21-28`) → fallback `'Ordynariat Polowy'`. `/profil` i `/aktualnosci` działają tylko dzięki `meta.title`; `document.title` **nie jest** aktualizowany per trasa (stały tytuł z `index.html:6`).
- Shell nawigacji (`App.vue`): `<TopBar @menu>` (fixed, `--bar-h` = 64 px) → w `open` nakładka `Drawer` w `div.only-mobile` (`App.vue:3`) → `.shell` z `.side.only-desktop` (Drawer `permanent`, `App.vue:5`) → `<main class="wrap">` → `<BottomNav class="only-mobile">` (`App.vue:8`).
- **Mobile (<1024 px):** widoczny hamburger (`TopBar.vue:2`), menu = overlay: mask + panel 320 px/85 vw (`style.css:75-80`), zamykany klikiem w maskę lub linkiem (`Drawer.vue:2,6-21`); dolna nawigacja 5 pozycji; `.wrap` max 768 px z paddingiem góra/dół `bar-h`+16/24 px (`style.css:33`) → treść nie chowa się pod paskami. Breakpoint tylko jeden: `@media (min-width: 1024px)` (`style.css:162`) — brak wariantu tabletowego.
- **Desktop (≥1024 px):** `.only-mobile` ukryte, `.only-desktop` widoczne (`style.css:163-164`), hamburger ukryty, TopBar pokazuje `.top-nav` z 5 linkami (`style.css:166-167`, `TopBar.vue:6-12`), sidebar 280 px sticky (`style.css:174-179`), `.wrap` bez limitu szerokości z paddingiem 24/32/64 px (`style.css:180`), `.list` zamienia się w siatkę 2 kolumn poza `.list.lines` (`style.css:181-183`), diagramy akordów zawijają zamiast scrollować (`style.css:184`).
- **Niespójność IA:** BottomNav ma `/duch`, ale nie ma Kontaktu ani Ustawień (`BottomNav.vue:2-21`); TopBar desktop ma Kontakt i Ustawienia, ale nie ma `/duch` (`TopBar.vue:7-15`); `/modlitwa` i `/duch` to ten sam ekran pod dwoma zakładkami.
- „Wyloguj” (`Drawer.vue:22-24,34-44`) usuwa **wszystkie** klucze `pielgrzym:*` (w tym motyw i duży tekst), zamyka drawer, robi `router.push('/plan')` i `location.reload()`; stan Pinia w pamięci jest kasowany dopiero przez reload.

## Warstwa danych

**Kształty JSON (zweryfikowane w całości, pole po polu):**
- `songs.json` — `Array(5)` obiektów: `id: string`, `title: string`, `category: string`, `author: string` (może być `''`), `tags: string[]` (może być `[]`), `lines: Array<{ text: string, chords: string }>` gdzie `chords` to symbole rozdzielone spacją (np. `"D G D"`). Razem 18 linii. `author` wypełniony tylko w 1 z 5 pieśni, `tags` tylko tam. Brak paginacji, brak `pilgrimageId`.
- `plan.json` — `Array(1)` dni: `day: string` („Dzień 1: 15 sierpnia”, używane jako klucz `v-for` w `PlanView.vue:5`), `route: string`, `events: Array(6)`. Wydarzenie: `id: string`, `title: string`, `time: string` („06:00”), `end: string` (obecne we wszystkich 6), `place: string`, `address: string`, `lat: number`, `lng: number`, `desc: string`, `tips: string[]`, `groups?: Array<{ name: string, sector: string }>` (tylko 1 z 6 wydarzeń), `contact: { name: string, role: string, phone: string }`. Brak daty ISO — dzień istnieje wyłącznie jako etykieta.
- `prayers.json` — `Array(5)`: `id: string`, `title: string`, `category: string`, `sub: string`, `text: string` (wieloakapitowy, separatory `\n\n`, render przez `white-space: pre-line` — `style.css:201`, `PrayerDetailView.vue:5`).
- `places.json` — `Array(3)`: `id: string`, `title: string`, `dist: string` (sformatowany tekst „2,4 km” — nie liczba), `lat: number`, `lng: number`, `desc: string`.
- `chords.json` — `Record<string, { fingers: Array<[stringNumber: number, fret: number]>, barres: Array<{ fromString: number, toString: number, fret: number }> }>`; 10 kluczy: `D G A C e E a d h F`; `barres` niepuste tylko dla `h` i `F`. Wszystkie 10 wpisów jest używanych w `songs.json` (wynika z `check-chords.mjs:4`).

**Stale-while-revalidate (dokładny przebieg):**
1. Start synchroniczny z localStorage: `main.js:16-17` → `prefs.apply()` + `library.refresh()`; sam store w `state()` czyta cache z fallbackiem na bundel — `library.js:11-18` (`read`) i `library.js:29-35` (`songs: read('pielgrzym:songs', bundledSongs)`, `plan: read('pielgrzym:plan', bundledPlan)`, `points: read('pielgrzym:points', seedPlaces)`, `favs: read('pielgrzym:favs', [])`). Dlatego pierwszy render **nigdy** nie czeka na sieć.
2. `refresh()` — `library.js:46-62`: flaga `_refreshing` blokuje równoległe odświeżenia; `Promise.allSettled([fetchRemote('/songs'), fetchRemote('/plan')])`; zapis do stanu i localStorage tylko gdy `!same(new, current)`, gdzie `same` = `JSON.stringify` porównanie całych struktur (`library.js:26,51-58`); `finally` zwalnia flagę. Odrzucone obietnice są **połykane** przez `allSettled` — brak logu i brak stanu błędu.
3. `fetchRemote` — `api.js:7-18`: brak `VITE_API_URL` → natychmiastowy `throw new Error('no api')` (`api.js:8`); `AbortController` + `setTimeout(2500)` (`api.js:9-10`); `!r.ok` → throw; zwraca `r.json()`.
4. Widoki wołają `lib.ensurePlan()`/`lib.ensureSongs()` na montażu (`PlanView.vue:25`, `EventView.vue:42`, `SongbookView.vue:27`, `SongView.vue:29`, `MapView.vue:73`), co ponownie odpala `refresh()` i zwraca dane już obecne w stanie (`library.js:38-45`).
5. Odświeżalne są **tylko** `songs` i `plan`. `prayers.json` (`PrayerView.vue:16`, `PrayerDetailView.vue:18`), `places.json` (seed) i `chords.json` (`ChordDiagram.vue:9`) są importowane bezpośrednio i nie mają żadnej ścieżki aktualizacji.
6. Kontrakt API: `.env.development:2` → `http://localhost:3000/api`; mock serwuje kształt 1:1 (`mock-server.mjs:9,14-19`), a `check-mock.mjs:13` porównuje `deepEqual` z lokalnym JSON.

**Klucze localStorage (5, wszystkie pisane przez JSON.stringify):**
| klucz | gdzie | zawartość |
| --- | --- | --- |
| `pielgrzym:songs` | `library.js:10,53` | cała tablica pieśni |
| `pielgrzym:plan` | `library.js:10,57` | cała tablica dni |
| `pielgrzym:points` | `library.js:10,66,71` | punkty mapy: seed z `places.json` + punkty zapisane z popupów |
| `pielgrzym:favs` | `library.js:10,75` | tablica `id` ulubionych modlitw |
| `pielgrzym:prefs` | `prefs.js:4,19` | `{ theme: 'light'|'dark', bigText: boolean }` |

Odczyt/zapis w `try/catch` (`library.js:11-25`) — błąd quota/private mode jest **cicho ignorowany**; w `library.js:30-33` fallback dotyczy tylko odczytu (świeżo zapisane dane bez persistencji nie są nigdzie sygnalizowane).

## Styl i design tokens

Wszystkie zmienne z `style.css:2-15`: `--primary: #1f2e35`; `--primary-container: #35444c`; `--surface: #f9f9f9`; `--surface-lowest: #ffffff`; `--surface-low: #f4f3f3`; `--surface-high: #e8e8e8`; `--on-surface: #1a1c1c`; `--on-surface-variant: #43474a`; `--outline: #73787b`; `--outline-variant: #c3c7ca`; `--chip-bg: rgba(53, 68, 76, 0.1)`; `--bar-h: 64px`. Razem **12** tokenów. Nadpisania dark (`style.css:215-227`) redefiniują **11** z nich (bez `--bar-h`): `--primary: #e6ecef`, `--primary-container: #b9c9d3`, `--surface: #1a1c1c`, `--surface-lowest: #242727`, `--surface-low: #202424`, `--surface-high: #2e3333`, `--on-surface: #f1f1f1`, `--on-surface-variant: #c3c7ca`, `--outline: #8a9194`, `--outline-variant: #3a4043`, `--chip-bg: rgba(185, 201, 211, 0.15)`.

- **Typografia (skala):** `h1` 24/32 w600; `h2` 20/28 w600; `p` 14/20; `.section-label`/`.eyebrow` 12 w500, uppercase, letter-spacing .08em; `.item-title` 20/28 w600; `.item-sub` 14 (clamp 1 linia, `-webkit-line-clamp`); `.top .title` 20/28; `.bottom a` 12 w500; `.tag` 12 w500 ls .06em; `.chip` 12 w500; `.song-line` 14; `.btn`/`.back-link` 14 w600; `.drawer a` 16; `.search-input` 16; `.material-symbols-outlined` 24 (w meta-row 20). Font: `font-family: Poppins, sans-serif` (`style.css:19`) — brak self-hostingu, brak `font-display` poza parametrem Google.
- **Spacing:** padding strony 16 px (`style.css:33`), desktop 24/32/64 (`style.css:180`); karta padding 16 / margin-bottom 12 (`style.css:96`); `.list-item` padding 16 (`style.css:100`); typowe odstępy 8/12/16/24 px; sekcje `h2` margin 24/8 (`style.css:37`).
- **Radius:** zerowy globalnie i wymuszony: `* { box-sizing: border-box; border-radius: 0 !important; }` (`style.css:16`) — zgodne z `design.md` → `docs/reference/design-ordynariat-portal.md:24,34-36`.
- **Motyw jasny/ciemny:** atrybut na `<html>`: `document.documentElement.dataset.theme = this.theme` (`prefs.js:16`) → selektor `[data-theme="dark"]` (`style.css:215`); stan w `pielgrzym:prefs`; przełącznik w `InfoView.vue:25-28`. **Brak** obsługi `prefers-color-scheme` — w całym `style.css` istnieje tylko jedna media query (`min-width: 1024px`, `style.css:162`).
- **Tryb dużego tekstu:** klasa `body.big-text` (`prefs.js:17,28-31`), styl: `body.big-text p, body.big-text .song-line { font-size: 16px; line-height: 24px }` i `body.big-text .item-sub { font-size: 15px }` (`style.css:230-231`). Nie skaluje nagłówków, `.tag`/`.chip` (nadal 12 px), `.btn`, `.meta-row`. Niezależny, nieutrwalany stepper rozmiaru istnieje też w `SongView.vue:16,32` (14→20 px, reset przy wyjściu z widoku).
- **Twarde kolory hex:** grep `#[0-9a-fA-F]{3,8}\b` w `src/**/*.{vue,css,js}` → **27 trafień**, z czego 20 to definicje tokenów (`style.css:3-12` i `216-225`), a **7 poza blokami tokenów**: `style.css:148` (`color: #fff` na badge akordu), `style.css:191` (`color: #fff` na `.btn`), `style.css:198` (`var(--error, #ba1a1a)` — token `--error` **nigdy nie jest zdefiniowany**), `MapView.vue:59` i `MapView.vue:97` (`#35444c` dla polilinii i markera GPS), `MapView.vue:110` (`#fff` na aktywnym chipie), `ChordDiagram.vue:22` (`color: '#35444C'` w konfiguracji `svguitar`). Dodatkowo poza `src/`: `index.html:8` (`theme-color #35444C` bez `media`) oraz kolory w manifeście.
- **Długie cienie/warstwy:** brak cieni; głębia tylko przez `box-shadow: inset` w aktywnym linku (`style.css:173`) i obramowania 1 px; z-index: topbar/bottomnav 50, maska 60, drawer 61, leaflet 0 (`style.css:48,62,75,77,207`).

## PWA

**Manifest (`public/manifest.webmanifest`, 13 linii) — pola dokładnie:** `name` = „Przewodnik Pielgrzyma — Ordynariat Polowy”; `short_name` = „Pielgrzym”; `start_url` = `"./"`; `scope` = `"./"`; `display` = `"standalone"`; `background_color` = `"#E6E6E6"`; `theme_color` = `"#35444C"`; `icons` = 192×192 `image/png` (bez `purpose`) i 512×512 `image/png` z `purpose: "any maskable"`. **Brak:** `id`, `lang`, `dir`, `description`, `orientation`, `categories`, `display_override`, `screenshots`, `shortcuts`, `prefer_related_applications`, ikony 180/96/monochrome/SVG. Rozmiary ikon zweryfikowane odczytem plików (192×192, 512×512) — deklaracje są prawdziwe; generator (`scripts/gen-icons.mjs:29-52`) wypełnia całe płótno tłem `#35444C`, więc `maskable` dla 512 jest uzasadnione.

**Service worker (`public/sw.js`):**
- Wersja cache: stała `const V = 'pielgrzym-v2'` (`sw.js:3`); precache `SHELL = ['./', './index.html', './manifest.webmanifest']` (`sw.js:4`) — **bez** assetów JS/CSS z buildu (hashe nieznane w źródle).
- `install`: `caches.open(V)` → `addAll(SHELL)` → `skipWaiting()` (`sw.js:6-8`).
- `activate`: usuwa wszystkie cache ≠ `V`, potem `clients.claim()` (`sw.js:10-16`).
- `fetch` (`sw.js:18-42`): pomija non-GET (`:19`) i **wszystko cross-origin** (`:21`); nawigacja = network-first, zapis odpowiedzi pod `./index.html`, offline = `cache.match('./index.html')` albo `Response.error()` (`:24-32`); pozostałe żądania = cache-first, przy pudle network + `cache.put(e.request, r.clone())`, a przy błędzie sieci `Response.error()` (`:33-41`).
- Rejestracja: `main.js:19-20` — tylko `import.meta.env.PROD` i `navigator.serviceWorker.register('./sw.js').catch(() => {})`; brak obsługi `updatefound`/`controllerchange`, brak komunikatu „nowa wersja”. `vite.config.js:3` ma `base: './'`, więc `dist/sw.js` i ścieżki w manifeście są relatywne (potwierdzone w `dist/index.html:7,13-14`).

**Udowodnione błędy / luki:**
1. `sw.js:21` przerywa dla cross-origin, a `index.html:11-12` ładuje Poppins i Material Symbols z `fonts.googleapis.com` → **offline ikony renderują się jako tekst ligatur** („menu”, „event_note”, „location_on”), a font spada do `sans-serif`. Jedyny wpis czcionkowy w precache to manifest — fontów nie ma nigdzie.
2. Cache-first bez rewalidacji dla wszystkiego same-origin (`sw.js:33-38`) + ręczna wersja cache (`sw.js:3`) → jeżeli `VITE_API_URL` w produkcji wskaże ten sam origin, odpowiedzi API zostaną zapisane **na stałe** (brak TTL, brak `Vary`, brak unieważnienia przy deployu). Dziś problem nie występuje, bo `.env.development` celuje w `localhost:3000` (inny origin).
3. Brak fallbacku offline dla podzasobów: `Response.error()` (`sw.js:30,40`) zamiast strony offline/assetu z cache → przy pierwszej wizycie offline bez cache użytkownik widzi zepsuty widok bez wyjaśnienia.
4. Rejestracja relatywna `'./sw.js'` (`main.js:20`) rozwiązuje się względem URL dokumentu, nie `scope` manifestu: przy wejściu na adres bez końcowego ukośnika (np. `…/legacy/pielgrzym-vue`) skrypt SW wskaże katalog wyżej i rejestracja padnie. `[inferred]` — zweryfikowano tylko, że ścieżka jest relatywna i że `base: './'`.
5. `theme_color` `#35444C` (`index.html:8`, manifest) i `background_color` `#E6E6E6` to wartości stałe, bez `media` → w trybie ciemnym pasek systemu i ekran startowy pozostają jasne (w kontraście do `--surface: #1a1c1c`) i powodują biały błysk przy starcie.
6. `dist/` jest obecny w drzewie mimo `.gitignore:7` (`dist/`) — w tym `dist/sw.js`; serwowanie starego builda z ręki może wskrzesić nieaktualny SW `[inferred]`.
7. Brak precache assetów buildu i brak „pierwsza wizyta offline” → wymaganie „offline-first” (`README.md:24`) działa dopiero po pierwszej udanej sesji online; brak też ikony 180×180 dla iOS (`index.html:9` podaje plik 192×192).

## Dług techniczny i ryzyka

1. **Hash routing vs. docelowy history mode** — `src/router.js:1,30` (`createWebHashHistory`) kontra `README.md:38` („Vue Router 4 (history mode)”). Każdy URL ma `#`, linki nie są indeksowalne, analityka i deep-linki działają inaczej. Koszt: średni — przepisanie routera + fallback Caddy + ponowny test offline (SW obsługuje nawigacje, więc sam SW nie blokuje migracji).
2. **Brak runnera testów** — `package.json:9`: `test` = `node check-chords.mjs && node check-mock.mjs`; brak Vitest/Playwright mimo deklaracji w `README.md:41`; brak katalogów testów w prototypie (glob `*.test.*`/`*.spec.*` = 0), `tests/e2e` i `tests/integration` istnieją tylko jako `.gitkeep`. Koszt: duży — każda zmiana w store/routerze jest bez siatki bezpieczeństwa.
3. **Brak TypeScript i typów kształtów** — brak `tsconfig.json`/`jsconfig.json`; props deklarowane luźno (`EventView.vue:39`, `PrayerDetailView.vue:20`, `SongView.vue:26` — `String`), JSON bez schematu, dostęp `chords[c]` bez typów (`check-chords.mjs:4`), brak `zod`. Koszt: średni/duży — model danych trzeba przepisać ręcznie przy PocketBase, bez kompilatora wyłapującego rozjazdy.
4. **Brak konfiguracji lintera/formattera** — brak `.eslintrc*`/`eslint.config.*`/`.prettierrc*` w prototypie i w rootcie (glob pusty), mimo że `package.json:22-24` (root) definiuje `lint`/`format`/`format:check`, a `package.json:34-41` deklaruje eslint/prettier. `.editorconfig` istnieje tylko w rootcie. Koszt: mały — `npm run lint` dziś nie ma czego uruchomić; styl pilnowany wyłącznie w review.
5. **Statyczne kształty danych vs. relacyjna baza** — brak jakiegokolwiek `pilgrimageId`/`date` w `songs/plan/prayers/places`; `day` jest etykietą używaną jako klucz (`PlanView.vue:5`); `time`/`end` to stringi `"HH:MM"` bez strefy; `dist` to sformatowany tekst „2,4 km” (`places.json:2`). Koszt: duży — normalizacja do kolekcji (pielgrzymki/dni/wydarzenia/pieśni/modlitwy/miejsca) + seed + migracja cache'u użytkowników.
6. **`chords.json` w formacie biblioteki** — `fingers`/`barres` to wejście `svguitar` (`chords.json:2-11`, `ChordDiagram.vue:21`), nie dane domenowe. Nie powinno trafić do bazy w tym kształcie; zostaje w bundlu klienta, ewentualnie z adapterem (`docs/superpowers/specs/2026-09-10-pielgrzym-vue-design.md:11-15,54`).
7. **localStorage jako baza** — całe tablice `songs`+`plan` w cache (`library.js:10,30-31,53,57`), brak wersjonowania schematu, TTL i ewakuacji; błędy zapisu połykane (`library.js:19-25`) → użytkownik traci ulubione/punkty bez komunikatu; przy wielu pielgrzymkach ~5 MB quota pęknie. Koszt: średni (IndexedDB/Workbox + wersja schematu + migracja kluczy).
8. **Cicha awaria całego odświeżania** — `api.js:8` rzuca `'no api'`, gdy brak `VITE_API_URL`; zmienna jest **tylko** w `.env.development:2` (brak `.env.production`), a `library.js:50` używa `allSettled`, więc produkcyjny build nigdy nic nie odświeża i **nikt się o tym nie dowie**: brak stanu błędu, wskaźnika „ostatnia aktualizacja”, retry/backoffu i banera offline. Dodatkowo `same()` (`library.js:26`) porównuje `JSON.stringify` całych zbiorów na głównym wątku przy każdym odświeżeniu → O(n) koszt rosnący z danymi.
9. **Widoki omijające store** — `PrayerView.vue:16` i `PrayerDetailView.vue:18` importują `prayers.json` bezpośrednio, `ChordDiagram.vue:9` — `chords.json`; tylko `songs`/`plan` mają ścieżkę odświeżania. Skutek: modlitwy nie mogą się zaktualizować bez nowego builda, a `favs` (`library.js:33,73-76`) mogą wskazywać na `id`, których po migracji do backendu już nie będzie.
10. **Zduplikowane destynacje nawigacji** — `/modlitwa` i `/duch` renderują ten sam `PrayerView` (`router.js:16,19`) z tym samym H1 „Modlitwa” (`PrayerView.vue:3`), ale osobnymi stanami aktywności (`BottomNav.vue:6,18`), a TopBar nie zna `/duch` (`TopBar.vue:7-11`) i BottomNav nie zna Kontaktu/Ustawień. Koszt: mały, ale dotyczy informacji architektury nawigacji przed przepisaniem na Vuetify.
11. **Funkcje-atrapy udające działające** — „Pobierz pełny plan (PDF)” to `window.print()` (`PlanView.vue:16,26`); lista dokumentów bez linków i plików (`InfoView.vue:17-20`); wszystkie telefony to `tel:+48000000000` (`ContactView.vue:6,10,15,19`); profil to fikcyjny „Jan Pielgrzym” (`InfoView.vue:7`); aktualności hardcoded (`InfoView.vue:44-48`). Koszt: średni — wymaga kolekcji, uploadu plików i realnych treści przed pokazaniem użytkownikom.
12. **Luki dostępności** — `.search-input:focus { outline: none }` bez zamiennika (`style.css:131`); przycisk tylko z ikoną bez etykiety (`MapView.vue:6`); brak `<label>` przy wyszukiwaniu (`SongbookView.vue:6`); zakładki chip bez `role`/`aria-pressed`, stan tylko kolorem (`MapView.vue:4-6`); drawer mobilny bez pułapki fokusu, `Esc`, `aria-modal` i roli dialogu, maska to zwykły `div` (`Drawer.vue:2`, `style.css:75`); `alert()` jako fallback schowka (`PrayerDetailView.vue:31`); brak skip-linku; brak `prefers-reduced-motion`; tryb dużego tekstu nie rusza 12-px tagów i chipów (`style.css:110,114,230-231`). Dla instytucji publicznej to ryzyko prawne (EAA/WCAG 2.2 AA). Koszt: średni.
13. **Motyw ciemny pokryty częściowo** — twarde `#35444c` w Leaflet (`MapView.vue:59,97`) i w diagramach (`ChordDiagram.vue:22`) zostają ciemne na ciemnym tle; `color: #fff` na `--primary-container` (`style.css:148,191`) w dark daje ~1,7:1 kontrastu (białe na `#b9c9d3`, `style.css:217`) — poniżej AA 4,5:1; `--error` nie istnieje, więc wszędzie leci jasny `#ba1a1a` z fallbacku (`style.css:198`); `theme-color` nie zmienia się z motywem (`index.html:8`). Koszt: mały/średni.
14. **Globalny `border-radius: 0 !important`** (`style.css:16`) to młot na cały DOM: przy Vuetify (ADR-0004, `README.md:37`) nadpisze każdy komponent z zaokrągleniem i utrudni odstępstwa od designu. Koszt: mały, ale warunek konieczny przed migracją UI.
15. **Powierzchnia XSS w popupach Leaflet** — `MapView.vue:44-45,55,63` składa HTML przez interpolację pól danych (`title`, `desc`, `place`, `time`) i wstrzykuje przez `bindPopup`; dziś dane są statyczne, ale po podłączeniu panelu admina/PocketBase to stored XSS (Vue escapuje szablony, ta ścieżka nie). Koszt: mały teraz, duży po backendzie.
16. **Brak trasy 404 i `scrollBehavior`** — `router.js:12-29` nie ma catch-all, więc nieznany hash pokazuje pusty shell; przejście z długiej listy zachowuje pozycję przewijania; `document.title` nie zmienia się per trasa (stały `index.html:6`), więc historia przeglądarki i zakładki mają jeden tytuł. Koszt: mały.
17. **Brak lazy-loadingu tras** — 10 widoków importowanych statycznie (`router.js:2-11`); build produkcyjny to 1 plik JS + 1 CSS + dynamiczny chunk `svguitar` (`dist/assets/`). Koszt: mały (`defineAsyncComponent`/`() => import()`), zysk istotny na słabej sieci w trasie.
18. **Niespójna obsługa błędów UI** — geolokalizacja bez `error` callbacku (`MapView.vue:95` → odmowa uprawnień to cicha nic); schowek łapany bez komunikatu (`SongView.vue:40`, `ContactView.vue:40`) przy jednoczesnym „Skopiowano!” na sukcesie; brak globalnego error handlera; `console.*` nie występuje ani razu (grep = 0) → brak jakiejkolwiek obserwowalności produkcji. Koszt: średni.
19. **Akcje niszczące bez potwierdzenia** — usunięcie punktu natychmiast i bez undo (`MapView.vue:16`, `SavedPointsView.vue:10`); „Wyloguj” kasuje wszystkie `pielgrzym:*` (w tym preferencje i ulubione) i wygląda jak wylogowanie z sesji (`Drawer.vue:22-24,34-44`). Koszt: mały/średni.
20. **Brak i18n** — wszystkie stringi w szablonach po polsku (np. `TopBar.vue:7-11`, `Drawer.vue:4-23`), `<html lang="pl">` na sztywno (`index.html:2`), brak `vue-i18n` i plików locale; tymczasem `design.md` → `docs/reference/design-ordynariat-portal.md:7` wskazuje „language versions (EN)” jako element portalu źródłowego. Koszt: średni (ekstrakcja stringów + przełącznik języka, najlepiej przed przepisaniem widoków).
21. **Martwe stany ładowania** — `v-if="!plan"` / `v-if="!songs"` (`PlanView.vue:2`, `SongbookView.vue:2`, `EventView.vue:2`, `SongView.vue:2`) nigdy nie zajdą, bo stan startuje z cache/bundla → „Ładowanie…” to kod nieosiągalny, a realnego stanu loading/error nie ma. Koszt: mały, ale trzeba zaprojektować od nowa pod backend.
22. **Powtórzone style lokalne** — identyczna reguła `h3.item-title { font-size: 20px; line-height: 28px; font-weight: 600; margin: 0 }` w pięciu plikach: `PlanView.vue:28`, `PrayerView.vue:17`, `MapView.vue:107`, `SavedPointsView.vue:21`, `InfoView.vue:55`, mimo że `.item-title` istnieje globalnie (`style.css:107`). Koszt: mały (dryf stylów, `<style>` bez `scoped` w każdym widoku).
23. **Konfiguracja dev poza repo** — `.env.development` jest ignorowany przez `.gitignore:31-32` (`.env.*`, jedynie `!.env.example`), więc adres API w dev nie jest wersjonowany. Koszt: mały (nowy dev nie wie, że trzeba uruchomić `mock-server.mjs`).
24. **Kontekst repozytorium (poza frontem, ale wpływa na plan)** — `README.md:34-43` linkuje ADR-y (`docs/adr/0001…0009`), których w repo nie ma (w `docs/adr/` są tylko `README.md` i `0000-szablon.md`), a `README.md:36` obiecuje TypeScript/Vuetify, których prototyp nie ma. Koszt: mały (spójność dokumentacji), ale to główne źródło rozjazdu oczekiwań wobec migracji.

## Mapa migracji do nowej struktury

Punkty docelowe pochodzą z faktów w repo: `package.json:12-16` (workspaces `apps/web`, `apps/admin`, `packages/*`; nazwy `@ordynariat/web`/`@ordynariat/admin`), `README.md:52-78` (drzewo), istniejące placeholdery `apps/web/src/features/.gitkeep`, `apps/api/seed/.gitkeep`, `packages/ui/src/.gitkeep`, `tests/e2e/.gitkeep`, `tests/integration/.gitkeep`, `infra/{caddy,scripts}/.gitkeep`, `docs/migracja/.gitkeep` oraz `README.md:36-41` (Vuetify 4, TS, history mode, vite-plugin-pwa + Workbox, Vitest/Playwright) i `README.md:72-73` (`legacy/pielgrzym-vue` = źródło migracji).

| obecnie (`legacy/pielgrzym-vue/…`) | gdzie w nowej strukturze | uwagi migracyjne |
| --- | --- | --- |
| `index.html`, `vite.config.js` | `apps/web/index.html`, `apps/web/vite.config.ts` | dodać Vuetify, TS, `vite-plugin-pwa` (zastępuje ręczny `public/sw.js`), usunąć `base: './'` na rzecz base z env |
| `src/main.js` | `apps/web/src/main.ts` | init Vuetify + `packages/api-client` + OTP (bez haseł) |
| `src/App.vue` | `apps/web/src/app/App.vue` (layout) | shell na `v-app`/`v-app-bar`/`v-navigation-drawer`/`v-bottom-navigation` |
| `src/router.js` | `apps/web/src/app/router/index.ts` | history mode + moduły per feature + guardy logowania/kontekstu pielgrzymki + catch-all 404 + `scrollBehavior` |
| `src/components/TopBar.vue`, `Drawer.vue`, `BottomNav.vue` | `apps/web/src/app/layout/` (lub `packages/ui/src/components/`) | ujednolicić IA: jedno źródło pozycji menu dla mobile/desktop, naprawić duplikat `/modlitwa` vs `/duch` |
| `src/components/ChordDiagram.vue` | `apps/web/src/features/songbook/components/ChordDiagram.vue` | zostaje jedynym miejscem znającym `svguitar`; kolor z tokenu motywu, nie `#35444C` |
| `src/views/PlanView.vue`, `EventView.vue` | `apps/web/src/features/plan/{views,components}/` | dane z repozytorium PocketBase zamiast `lib.plan`; realny eksport PDF zamiast `window.print()` |
| `src/views/PrayerView.vue`, `PrayerDetailView.vue` | `apps/web/src/features/prayers/` | podłączyć do kolekcji `prayers` (dziś import JSON) |
| `src/views/SongbookView.vue`, `SongView.vue` | `apps/web/src/features/songbook/` | filtr przenieść do composable/store; stepper czcionki połączyć z trybem dużego tekstu |
| `src/views/MapView.vue`, `SavedPointsView.vue` | `apps/web/src/features/map/` | Leaflet w komponencie + composable; escapować popupy (XSS); potwierdzenie usunięcia |
| `src/views/ContactView.vue` | `apps/web/src/features/contact/` | realne dane kontaktowe z backendu (dziś `tel:+48000000000`) |
| `src/views/InfoView.vue` | `apps/web/src/features/info/` + `features/settings/` | rozbić na 4 niezależne widoki; `/ustawienia` → motyw + duży tekst + język |
| `src/stores/library.js` | `apps/web/src/features/*/stores/` + `packages/api-client/` | cache w IndexedDB/Workbox, wersjonowanie schematu, jawny stan loading/error, sync po OTP |
| `src/stores/prefs.js` | `apps/web/src/features/settings/stores/prefs.ts` | motyw przez Vuetify theme + `prefers-color-scheme`; `big-text` jako skala typografii |
| `src/api.js` | `packages/api-client/src/http.ts` (lub SDK PocketBase) | zachować twardy timeout i „cache-first, sieć w tle”, dodać retry/telemetrię błędów |
| `src/style.css` (tokeny) | `packages/ui/src/styles/tokens.css` + theme Vuetify | **usunąć** `border-radius: 0 !important`; dodać `--error`; przenieść wszystkie 7 twardych hexów do tokenów |
| `src/data/songs.json` | `apps/api/seed/songs.json` → kolekcja `songs` (+ `pilgrimageId`) | `npm run pb:seed` (`package.json:30`) |
| `src/data/prayers.json` | `apps/api/seed/prayers.json` → kolekcja `prayers` | `text` jako markdown/HTML z sanitizacją |
| `src/data/plan.json` | `apps/api/seed/plan.json` → kolekcje `days` + `events` | rozbić `day` na ISO date + numer dnia; `time`/`end` na pola czasowe |
| `src/data/places.json` | `apps/api/seed/places.json` → kolekcja `places` | `dist` rozbić na liczbę + jednostkę |
| `src/data/chords.json` | `apps/web/src/features/songbook/data/chords.json` | zostaje po stronie klienta (format `svguitar`), nie kolekcja |
| `public/manifest.webmanifest`, `public/sw.js` | `apps/web/` — generowane przez `vite-plugin-pwa`/Workbox | zachować strategię (network-first nawigacja, cache-first assety) + precache fontów/ikon, fallback offline, `theme_color` z `media` |
| `public/icons/*`, `scripts/gen-icons.mjs` | `apps/web/public/icons/`, `scripts/gen-icons.mjs` | dodać 180×180 i monochrome |
| `.env.development`, `.env.example` | `apps/web/.env.example` + root `.env.example` | jawnie wersjonować przykład (dziś `.env.*` ignorowane) |
| `mock-server.mjs`, `check-mock.mjs` | `tests/integration/` (Playwright + compose) albo usunięcie | zastąpione przez PocketBase w Dockerze (`npm run docker:up`) |
| `check-chords.mjs` | `tests/unit/` (Vitest) | walidacja słownika akordów jako test jednostkowy |
| `package.json` (prototyp) | pozostaje w `legacy/pielgrzym-vue/` (poza workspace'ami) | archiwum referencyjne; `README.md:114-120` dokumentuje jego uruchamianie |
| `dist/` | usunąć | artefakt buildu, ignorowany przez `.gitignore:7` |
| — (brak odpowiednika) | `apps/admin/src/features/`, `packages/shared/`, `packages/api-client/`, `apps/api/hooks/`, `infra/docker/` | nowe obszary: panel Airtable-like, typy+zod, typowany klient, hooki PocketBase (OTP), compose |
| `docs/superpowers/specs/`, `docs/superpowers/plans/` | bez zmian (`docs/superpowers/`) | spec prototypu: `docs/superpowers/specs/2026-09-10-pielgrzym-vue-design.md` |
