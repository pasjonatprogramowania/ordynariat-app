# Wydajność i cache PWA

Dokument opisuje, co aplikacja pielgrzyma trzyma na urządzeniu, na jak długo
i dlaczego, oraz jak mierzymy budżety startu. Źródło decyzji:
[ADR-0005](../adr/0005-pwa-offline-first.md),
[ADR-0006](../adr/0006-strategia-testow.md),
[ADR-0010](../adr/0010-lokalizacja-bezpieczenstwo-danych.md),
[ADR-0016](../adr/0016-lokalne-fonty-i-ikony.md),
[ADR-0094](../adr/0094-budzet-initial-js-275-kb.md).

## Dwa poziomy cache — nie duplikują się

| Poziom | Co przechowuje | Gdzie | Kto nim zarządza |
| --- | --- | --- | --- |
| Transportowy | odpowiedzi HTTP (GET) na treści publiczne | Cache Storage (Workbox) | service worker z `vite-plugin-pwa` |
| Domenowy | dane po walidacji zod, z wersją schematu i TTL | IndexedDB / localStorage | repozytoria `packages/api-client` |

Kolejność odczytu przy starcie: **store Pinia → IndexedDB/localStorage →
odpowiedź z Workbox → sieć**. Workbox daje szybki pierwszy render, zanim
wystartuje warstwa domenowa; warstwa domenowa rozstrzyga, czy dane są świeże
i zgodne ze schematem.

Kolejka zapisów offline jest trzecim, niezależnym mechanizmem: trzyma
**operacje do wysłania**, nie odpowiedzi HTTP (P-04, ADR-0017).

## Co cache'ujemy

| Wzorzec | Strategia | Cache / TTL | Uzasadnienie |
| --- | --- | --- | --- |
| `/api/collections/(songs\|prayers\|plan_days\|events\|map_points\|news\|documents\|contact_persons\|pilgrimages\|groups)` | `NetworkFirst`, timeout **3 s** | `ordynariat-api-v1`, max 200 wpisów, 7 dni, tylko 200 | Konfiguracja pielgrzymki musi być dostępna bez sieci; 3 s to limit z AGENTS.md § 8.4. |
| `/api/collections/(participants\|users\|consents\|access_logs\|favorites\|user_points\|push_subscriptions\|email_messages)` | `NetworkOnly` | — | Dane osobowe i per-użytkownik — **nigdy** w Cache Storage (ADR-0010 § 6). |
| `/api/collections/users/(auth-with-otp\|request-otp\|auth-refresh)` | `NetworkOnly` | — | Kody OTP i tokeny nie mogą zostać na urządzeniu. |
| `POST`, `PATCH`, `PUT`, `DELETE` pod `/api/` | `NetworkOnly` | — | Workbox nie cache'uje metod zapisu; jawne reguły blokują przypadkowe rozszerzenia. |
| `request.destination === 'font'` | `CacheFirst` | `ordynariat-fonts-v1`, 30 wpisów, 365 dni, tylko 200 | Pliki `woff2` mają hash w nazwie — są niezmienne. |
| App shell (JS, CSS, HTML, ikony, manifest) | precache | `workbox-precache-v2` | Offline start bez sieci (ADR-0005 § 1). |

**Zasada wiążąca:** nowa kolekcja musi być jawnie dopisana do jednej z grup
w `apps/web/src/pwa/runtimeCaching.ts`. Brak wpisu oznacza brak cache — nigdy
„domyślne cache-first". Pilnuje tego `runtimeCaching.test.ts`.

## Unieważnianie

- Zmiana kontraktu API → nowa nazwa cache (`ordynariat-api-v2`);
  `cleanupOutdatedCaches` usuwa starą.
- Nowa wersja aplikacji → nowy precache manifest i nowy service worker;
  aktywacja dopiero po kliknięciu „Odśwież" (P-05).
- TTL (7 dni) jest zabezpieczeniem, nie głównym mechanizmem unieważniania.

## Fonty i ikony

| Zasób | Pliki | Rozmiar |
| --- | --- | --- |
| Poppins 400/500/600/700, `latin` + `latin-ext` | 8 × `woff2` w `public/fonts` | 52,3 kB |
| Ikony MDI | 45 glifów SVG w `src/icon-set.ts` | 0 kB fontu (kod w bundlu) |

Z-14 usunął font MDI (403 kB) i jego CSS (417 kB) na rzecz importowanych glifów
SVG - dzięki temu precache zmalał o ~780 KiB, a ikony działają offline bez fontu.
Poppins jest hostowany lokalnie (bez Google Fonts) w podzbiorach `latin`
i `latin-ext`; preload dotyczy tylko wariantu 400. Dodanie nowej ikony `mdi-*`
wymaga wpisu w `src/icon-set.ts` - pilnuje tego test `icons.spec.ts`.

## Budżety (bramka CI)

Progi liczbowe są w [`tests/lighthouse/budgets.json`](../../tests/lighthouse/budgets.json),
a egzekwowane asercje w [`tests/lighthouse/lighthouserc.json`](../../tests/lighthouse/lighthouserc.json).
Initial/start JS pilnuje dodatkowo `scripts/check-bundle-size.mjs`. Zmiana progu wymaga
zmiany pliku **i** nowego ADR-a.

| Metryka | Limit | Gdzie sprawdzane |
| --- | --- | --- |
| Initial JS w HTML | ≤ 275 kB gzip (ADR-0094) | `scripts/check-bundle-size.mjs`, Lighthouse |
| Start JS (do interaktywności) | ≤ 275 kB gzip (ADR-0094) | `scripts/check-bundle-size.mjs` |
| CSS | ≤ 60 kB gzip | Lighthouse |
| Fonty | ≤ 38,4 kB | Lighthouse (`resource-summary:font:size`) |
| Obrazy | 0 B (ADR-0100) | Lighthouse (`resource-summary:image:size`) |
| Suma zasobów | ≤ 1,5 MB | Lighthouse |
| LCP na 4G | ≤ 2 500 ms | Lighthouse CI |
| TTI | ≤ 3 500 ms | Lighthouse CI |
| TBT | ≤ 300 ms | Lighthouse CI |
| CLS | ≤ 0,1 | Lighthouse CI |
| Performance score | ≥ 0,9 | Lighthouse CI |
| Precache zawiera JS, CSS i `woff2` | wymagane | `scripts/check-pwa-build.mjs`; krok CI `build` (#398) |

<!-- lighthouse-routes -->
**Stan egzekwowania (2026-12-20):** pomiar Lighthouse obejmuje 3 trasy
krytyczne - `/logowanie`, `/modlitwy`, `/spiewnik` (#744) - jako medianę
z 3 przebiegów plus 1 rozgrzewkę poza medianą. Wiersze tabeli z Lighthouse mają
asercję w `lighthouserc.json`, a pozostałe pilnuje skrypt z trzeciej kolumny. Mierzona strona to statyczny
build bez API (akapit niżej), więc budżety fontów i obrazów odnoszą się do
statycznego shella, a nie do widoków z danymi. Wartości progów fontów i obrazów
pochodzą z pomiaru w CI (mediana przebiegów): 30 548 B fontów, 0 B obrazów.

Trasy `/plan` i `/mapa` usunięto z pomiaru świadomie w PR #744, bo wymagają
logowania. Leniwe chunki widoków (np. `vendor-leaflet` na `/mapa`, `vendor-svguitar`
w śpiewniku) nie są objęte Lighthouse na żadnej trasie, bo w mierzonym buildzie
aplikacja się nie montuje.
`scripts/check-bundle-size.mjs` liczy initial JS (wejście i importy statyczne)
oraz start JS (wejście z dynamicznymi importami wejścia, np. `bootstrap`),
sprawdza limit 275 kB i to, czy moduły z `FORBIDDEN_START_MODULES` (`leaflet`,
`svguitar`, `pdf`, `html5-qrcode`) nie trafiły do startu; rozmiaru leniwego
chunka nie mierzy. Pomiar zalogowanego `/plan` z seedowanym API zostaje osobnym
punktem w #393, a akceptacja ADR-0100 należy do właściciela.

Panel admina (`apps/admin`) nie ma budżetu JS (ADR-0100): to narzędzie
organizatora na desktopie, a ADR-0094 dotyczy aplikacji pielgrzyma.

Job `lighthouse` w [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml)
uruchamia się po `build` (poza PR-ami tylko z dokumentacją), publikuje raport,
a przy niepowodzeniu także komentarz w PR.
Mierzy artefakt `dist-web` zbudowany bez `VITE_PB_URL`: w takim buildzie
`apps/web/src/stores/session.ts` rzuca „Brak VITE_PB_URL w buildzie produkcyjnym”,
więc aplikacja się nie montuje i pod każdą z mierzonych tras (`/logowanie`,
`/modlitwy`, `/spiewnik`) serwowany jest statyczny shell bez sesji i danych -
nie pełny plan z API. To świadome ograniczenie: pełny, zalogowany `/plan`
z seedowanym API przekracza twarde limity `resource-summary:script:size`
(507,6 kB > 307,2 kB) i `interactive` (5,38 s > 3,5 s); poprawa wymaga
osobnego zadania wydajnościowego.
Pomiar to **3 przebiegi** na trasę; asercje z `aggregationMethod: "median"` biorą
medianę, a rozmiary zasobów (`resource-summary:*`) najlepszy przebieg -
3 trasy × 3 = 9 przebiegów plus rozgrzewka mieszczą się w `timeout-minutes: 20`;
pojedynczy przebieg na zajętej maszynie potrafi wahać się o ±50 ms TBT. Regresja LCP
względem [`baseline.json`](../../tests/lighthouse/baseline.json) blokuje merge, gdy
**najniższe LCP** wszystkich przebiegów trasy przekroczy
`max(baseline × 1,15, baseline + 175 ms)`: symulowany LCP jest kwantowany przez RTT
(150 ms), więc szum tylko wydłuża przebiegi, a prawdziwa regresja podnosi wszystkie;
175 ms to jedno RTT plus margines. Świadomy koszt: stałe pogorszenie o jedno RTT
(do 175 ms) nie blokuje już merge'a, widać je tylko w tabeli i w wypisanym najniższym LCP. Tabela pokazuje przebieg reprezentatywny (medianę),
a raport wypisuje najniższe LCP i dopuszczalny limit.

### Baseline regresji

[`baseline.json`](../../tests/lighthouse/baseline.json) trzyma pomiary **per
trasa** (`routes["/logowanie"]`): LCP, CLS, TBT, start JS i datę pomiaru. To pomiar
z CI w tym samym środowisku co bramka (statyczny shell `/logowanie`,
mobile 4G), nie budżet - budżety są w `lighthouserc.json`. Baseline starszy niż
**90 dni** kończy `report.mjs` kodem 1, żeby bramka nie porównywała do
nieaktualnego pomiaru. Baseline z pomiarem 2026-12-22 traci ważność 2027-03-22;
termin to zawsze `measuredAt` + 90 dni.

<!-- lighthouse-baseline -->
Z bazą porównywane są trasy `/logowanie`, `/modlitwy` i `/spiewnik`.
Trasy `/plan` i `/mapa` wymagają sesji (`requiresAuth: true`), więc w statycznym
`vite preview` bez API nie da się zmierzyć ich pełnej zawartości; ich ciężkie
chunki (Leaflet, `svguitar`) i rozmiar startu chronią `chunks.spec.ts` oraz
`check-bundle-size.mjs`.
Wpis dla `/logowanie` pochodzi z przebiegu CI (baza 604,2 ms), a wpisy dla
`/modlitwy` (607,4 ms) i `/spiewnik` (607,5 ms) z lokalnego pomiaru `lhci`
z 2026-12-28 (wartości z linii „najniższe z przebiegów”). Gdy trasa z bazy
nie ma raportu w manifeście albo wybrana trasa nie ma wpisu w `routes`,
`report.mjs` kończy się kodem 1.

Aktualizacja: uruchom job `lighthouse` w CI (lub lokalny `npx lhci autorun`),
odczytaj z jego logu (krok „Raport porównawczy z bazą”) wartości dla każdej trasy
i wpisz je do `baseline.json` z datą `measuredAt`: LCP z linii „najniższe z
przebiegów”, pozostałe z kolumny „bieżąco”.
Mediana LCP potrafi zawierać dodatkowe RTT i zawyżyłaby limit. Baseline aktualizuj w tym samym PR co
świadoma zmiana progów (nowy ADR) albo gdy pomiar przekroczy 90 dni - nigdy po
to, żeby przepuścić regresję.

## Start aplikacji (P-09)

Start jest dwufazowy:

1. **App shell z HTML** - statyczny nagłówek i tytuł w `index.html` renderują się
   bez JS (`FCP ≈ 0,8 s` na mobile 4G). Motyw i skala tekstu są ustawiane inline
   przed pierwszym malowaniem.
2. **Bootstrap po pierwszej klatce** - `main.ts` nie importuje Vue ani Quasara;
   po dwóch `requestAnimationFrame` dynamicznie ładuje `bootstrap.ts`. LCP nie
   czeka na wykonanie ~142 kB gzip JS, a użytkownik od razu widzi shell.

Po zamontowaniu aplikacji osobno doczytują się: wybór pielgrzymki (`QSelect`),
nawigacja boczna i dolna oraz leniwe widoki. Dzięki temu zadania na głównym
wątku są krótsze (TBT), a zmiana kodu aplikacji nie unieważnia vendorów.

### Wyniki po optymalizacji

| Miara | Przed Z-14 | Po Z-14 | Zmiana |
| --- | --- | --- | --- |
| Initial JS w HTML (gzip) | 174,5 kB | **1,1 kB** | −173,4 kB |
| Start JS do interaktywności (gzip) | 174,5 kB | **142,3 kB** | −32,2 kB |
| CSS (gzip) | 88,8 kB | **23,2 kB** | −65,6 kB |
| Font ikon MDI | 403 kB fontu + 417 kB CSS | **0** (SVG w JS) | usunięty z precache |
| Precache Workbox | 39 wpisów / 1 973 KiB | **72 wpisy / 1 191 KiB** | −782 KiB |

Lighthouse mobile 4G dla `/plan` (pomiar historyczny sprzed #744, mediana przebiegów): **performance 0,97–0,99**,
**LCP ≈ 1 090 ms**, **TBT 120–196 ms**, **TTI 2,44–2,59 s**, **CLS 0,0**.
Pojedyncze przebiegi na nieobciążonej maszynie: LCP 1 089–1 094 ms, TBT 120–196 ms.

### Chunki (nazwy stabilne)

| Chunk | Rozmiar (gzip) | Ładowany na starcie |
| --- | --- | --- |
| `index` (wejście) | 1,1 kB | tak (HTML) |
| `bootstrap` (aplikacja + Quasar dla shella) | 55,9 kB | tak, po pierwszej klatce |
| `vendor-vue` (vue, router, pinia, i18n) | 60,8 kB | tak, po pierwszej klatce |
| `vendor-zod` (walidacja odpowiedzi API) | 24,6 kB | tak, po pierwszej klatce |
| `QSelect` (wybór pielgrzymki) | 50,8 kB | tuż po mount (osobny chunk) |
| `vendor-leaflet` | 48,6 kB | tylko `/mapa` (dynamiczny import) |
| `vendor-svguitar` | 69,9 kB | tylko widok pieśni z akordami |

`/plan` nie pobiera Leaflet ani `svguitar` - pilnuje tego test
`apps/web/src/app/__tests__/chunks.spec.ts` (analiza `dist/.vite/manifest.json`).

## Audyt wydajności (#368)

- **Strażnik chunków startowych:** `scripts/check-bundle-size.mjs` eksportuje
  `FORBIDDEN_START_MODULES = ['leaflet', 'svguitar', 'pdf', 'html5-qrcode']` i
  `findForbiddenStartChunks(files)`. `main()` sprawdza nim start JS - wyciek
  któregokolwiek z tych modułów do startu kończy się komunikatem
  `PRZEKROCZONO strażnik chunków startowych: ...` i kodem wyjścia 1.
  Test: `tests/unit/ci/bundle-guard.test.mjs`.
- **Inwentaryzacja skryptów firm trzecich:** brak zewnętrznej telemetrii
  (AGENTS.md § 5), więc Partytown nie jest potrzebny - nie dodajemy go.
- **Audyt `URL.createObjectURL`:** wszystkie wywołania w `apps/web`, `apps/admin`
  i `packages/ui` mają sparowane `URL.revokeObjectURL` (przy błędzie, po użyciu
  albo w sprzątaniu), więc bloby nie wyciekają.
- **Wynik `check-bundle-size.mjs` (CI, `npm ci`, PR #637):** initial JS `1,7 kB` gzip,
  start JS `229,1 kB / 275,0 kB` gzip (`vendor-vue` `190,8 kB`), 0 wycieków z
  `FORBIDDEN_START_MODULES` (zapas `45,9 kB` względem limitu ADR-0094).

## Jak zmierzyć samemu

```bash
# 1. Budżet JS (czyta dist/.vite/manifest.json)
npm run build -w @ordynariat/web
node scripts/check-bundle-size.mjs apps/web/dist

# 2. Bramka PWA (precache i manifest)
node scripts/check-pwa-build.mjs

# 3. Lighthouse na zbudowanej aplikacji (mobile 4G, 3 trasy × 3 przebiegi)
npx lhci autorun --config tests/lighthouse/lighthouserc.json

# 4. Porównanie z bazą (regresja LCP = kod wyjścia 1)
node tests/lighthouse/report.mjs
```

Podgląd lokalny: `npm run preview -w @ordynariat/web` i profilowanie w DevTools.
Wynik na zajętej maszynie traktuj jako sygnał regresji, nie wartość bezwzględną.

## Pierwszy render na urządzeniu użytkownika (P-10)

Po każdym starcie `measureFirstRender()` (`apps/web/src/app/performance/firstRender.ts`)
zapisuje w `localStorage` pod kluczem `ordynariat:perf` maksymalnie 50 próbek:
`ttfBMs`, `domContentLoadedMs`, `firstContentfulPaintMs`, `loadEventEndMs`, `recordedAt`.
Zero danych osobowych i zero wysyłki na zewnątrz - zgodnie z AGENTS.md § 5.
Mediana jest widoczna w `/ustawienia` → „Stan aplikacji".

## Testy obciążeniowe (k6)

Obciążenie stosu mierzą scenariusze k6 z [`tests/load/`](../../tests/load/README.md)
(`steady` i `burst`, progi SLA w `common.js`), uruchamiane ręcznie workflow
[`.github/workflows/load-test.yml`](../../.github/workflows/load-test.yml)
(`workflow_dispatch`, nigdy na PR ani push). Decyzja:
[ADR-0111](../adr/0111-testy-obciazeniowe-k6-i-bramki-sla.md).

Wynik bazowy maksymalnej liczby VU na docelowym hoście jest `[PLANOWANE]` w
[#558](https://github.com/pasjonatprogramowania/ordynariat-app/issues/558).

## Testy

```bash
npm run test -w @ordynariat/web -- runtimeCaching
npm run test -w @ordynariat/web -- fonts
npm run test -w @ordynariat/web -- manifest
npm run test -w @ordynariat/api-client -- writeQueue
```
