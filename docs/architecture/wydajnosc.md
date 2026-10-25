# Wydajność i budżety - Ordynariat App

> Dokument opisuje **zmierzone** budżety startu aplikacji pielgrzyma, podział na chunki,
> strategię cache i sposób powtórzenia pomiaru. Decyzje: [ADR-0005](../adr/0005-pwa-offline-first.md)
> i [ADR-0006](../adr/0006-strategia-testow.md). Wymaganie: AGENTS.md § 8.4.

## 1. Budżety (egzekwowane w CI)

Progi są zapisane w [`tests/lighthouse/budgets.json`](../../tests/lighthouse/budgets.json)
i w asercjach [`tests/lighthouse/lighthouserc.json`](../../tests/lighthouse/lighthouserc.json).
Zmiana progu wymaga zmiany pliku **i** nowego ADR-a - inaczej bramka „przyzwyczaja się" do regresji.

| Metryka | Budżet | Źródło pomiaru |
| --- | --- | --- |
| Initial JS (gzip) | ≤ 250 kB (256 000 B) | `scripts/check-bundle-size.mjs` + Lighthouse |
| CSS (gzip) | ≤ 60 kB | Lighthouse `resource-summary:stylesheet:size` |
| Fonty | ≤ 400 kB | Lighthouse / `budgets.json` |
| Obrazy | ≤ 300 kB | Lighthouse / `budgets.json` |
| Suma zasobów | ≤ 1,5 MB | Lighthouse `resource-summary:total:size` |
| LCP (mobile 4G) | ≤ 2 500 ms | Lighthouse CI |
| TTI / interactive | ≤ 3 500 ms | Lighthouse CI |
| TBT | ≤ 300 ms | Lighthouse CI |
| CLS | ≤ 0,1 | Lighthouse CI |
| Lighthouse performance | ≥ 0,9 | Lighthouse CI |

Bramka: job `lighthouse` w [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml)
uruchamia się po `build`, publikuje raport jako artefakt, wkleja podsumowanie do PR
i blokuje merge przy naruszeniu asercji lub regresji LCP > 15% względem
[`tests/lighthouse/baseline.json`](../../tests/lighthouse/baseline.json).

## 2. Wyniki po optymalizacji (P-08, P-09)

Pomiar na zbudowanej aplikacji (`npm run build -w @ordynariat/web` + `node scripts/check-bundle-size.mjs apps/web/dist`).

| Miara | Przed Z-14 | Po Z-14 | Zmiana |
| --- | --- | --- | --- |
| Initial JS w HTML (gzip) | 174,5 kB | **1,1 kB** | −173,4 kB |
| Start JS do interaktywności (gzip) | 174,5 kB | **142,3 kB** | −32,2 kB |
| CSS (gzip) | 88,8 kB | **23,2 kB** | −65,6 kB |
| Font ikon MDI | 403 kB fontu + 417 kB CSS | **0** (SVG w JS) | usunięty z precache |
| Fonty tekstu | @fontsource (wiele podzbiorów) | **52,3 kB** (Poppins 400–700, latin + latin-ext) | mniej pobieranych plików |
| Precache Workbox | 39 wpisów / 1 973 KiB | **72 wpisy / 1 191 KiB** | −782 KiB |

Start aplikacji jest dwufazowy (P-09):

1. **App shell z HTML** - statyczny nagłówek i tytuł w `index.html` renderują się bez JS
   (`FCP ≈ 0,8 s` na mobile 4G). Motyw i skala tekstu są ustawiane inline przed
   pierwszym malowaniem.
2. **Bootstrap po pierwszej klatce** - `main.ts` nie importuje Vue ani Quasara;
   po dwóch `requestAnimationFrame` dynamicznie ładuje `bootstrap.ts`. Dzięki temu
   LCP nie czeka na wykonanie ~142 kB gzip JS, a użytkownik od razu widzi shell.

Aplikacja staje się interaktywna po ~2,5–3,0 s (TTI), co również jest budżetowane.
Glify SVG zastąpiły 403 kB fontu ikon i 417 kB jego CSS - netto pobieramy znacznie
mniej, a start JS zmalał o 32,4 kB względem poprzedniego pomiaru.

### Wynik Lighthouse (mobile 4G, `/plan`, po optymalizacji)

Mediana z 3 przebiegów (`aggregationMethod: "median"` w LHCI) - pojedynczy przebieg
waha się o ±15 ms TBT, więc bramka nie może zależeć od jednego pomiaru.

| Metryka | Wynik (mediana) | Budżet |
| --- | --- | --- |
| Performance score | **0,94** | ≥ 0,9 |
| LCP | **≈ 980 ms** | ≤ 2 500 ms |
| FCP | ≈ 810 ms | — |
| TBT | **≈ 290 ms** | ≤ 300 ms |
| TTI (interactive) | ≈ 2 900 ms | ≤ 3 500 ms |
| CLS | 0,0158 | ≤ 0,1 |
| Transfer JS | 194,9 kB | ≤ 256 000 B |
| Transfer CSS | 23,5 kB | ≤ 60 000 B |
| Transfer łącznie | 260–270 kB | ≤ 1,5 MB |

### Chunki (nazwy stabilne, używane w raportach)

| Chunk | Rozmiar (gzip) | Ładowany na starcie |
| --- | --- | --- |
| `index` (wejście) | 1,1 kB | tak (HTML) |
| `bootstrap` (aplikacja + Quasar dla shella) | 55,9 kB | tak, po pierwszej klatce |
| `vendor-vue` (vue, router, pinia, i18n) | 60,8 kB | tak, po pierwszej klatce |
| `vendor-zod` (walidacja odpowiedzi API) | 24,6 kB | tak, po pierwszej klatce |
| `QSelect` (wybór pielgrzymki) | 50,8 kB | tuż po mount (osobny chunk) |
| `vendor-leaflet` | 48,6 kB | tylko `/mapa` (dynamiczny import) |
| `vendor-svguitar` | 69,9 kB | tylko widok pieśni z akordami |
| `MapView` + CSS mapy | 7,1 kB + 6,5 kB | tylko `/mapa` |

`/plan` nie pobiera Leaflet ani `svguitar` - pilnuje tego test
`apps/web/src/app/__tests__/chunks.spec.ts` (analiza `dist/.vite/manifest.json`).

## 3. Co cache'ujemy, na jak długo i dlaczego

Dwa poziomy, które się nie duplikują:

1. **Workbox** - warstwa transportowa (odpowiedzi HTTP). Działa przed inicjalizacją
   IndexedDB, więc pierwszy render nie czeka na sieć.
2. **Store + IndexedDB** (`withCache` w `packages/api-client`) - warstwa domenowa:
   wersjonowanie schematu, TTL i walidacja zod.

Kolejność odczytu: store → IndexedDB → odpowiedź z Workbox → sieć.

| Zasób | Strategia | Cache | TTL / limit | Dlaczego |
| --- | --- | --- | --- | --- |
| App shell (JS/CSS/HTML/woff2/png/webmanifest) | precache | `workbox-precache` | do zmiany wersji | start bez sieci |
| Konfiguracja pielgrzymki (`songs`, `prayers`, `days`, `events`, `map_points`, `news`, `documents`, `contact_persons`) | `NetworkFirst`, timeout 3 s | `ordynariat-api` | 7 dni / 200 wpisów | dane publiczne, mogą być chwilę nieaktualne |
| `participants`, `users`, `consents`, `access_logs` | `NetworkOnly` | - | - | dane osobowe - zakaz cache (ADR-0005 § 2, ADR-0010 § 6) |
| Uwierzytelnianie (`request-otp`, `auth-with-otp`, `auth-refresh`) | `NetworkOnly` | - | - | kody OTP to sekrety |
| Zapis (`POST`, `PATCH`, `DELETE`) | `NetworkOnly` | - | - | kolejka zapisów obsługuje ponowienia |
| Fonty lokalne | `CacheFirst` | `ordynariat-fonts` | wersja pliku | niezmienne |

Po zmianie kontraktu API podnieś nazwę cache (`ordynariat-api-v2`) - `cleanupOutdatedCaches`
usuwa starą. Nowa kolekcja bez wpisu w `runtimeCaching` **nie jest cache'owana**.

## 4. Jak zmierzyć samemu

```bash
# 1. Budżet initial JS (czyta dist/.vite/manifest.json)
npm run build -w @ordynariat/web
node scripts/check-bundle-size.mjs apps/web/dist

# 2. Lighthouse na zbudowanej aplikacji (mobile 4G)
npx lhci autorun --config tests/lighthouse/lighthouserc.json

# 3. Porównanie z bazą (LCP > +15% = kod wyjścia 1)
node tests/lighthouse/report.mjs
```

Podgląd lokalny: `npm run preview -w @ordynariat/web` i profilowanie w DevTools
(Lighthouse → mobile, throttling „Simulated Slow 4G"). Wynik na komputerze deweloperskim
traktuj jako sygnał regresji, nie wartość bezwzględną.

### Pierwszy render na urządzeniu użytkownika (P-10)

Po każdym starcie `measureFirstRender()` (`apps/web/src/app/performance/firstRender.ts`)
zapisuje w `localStorage` pod kluczem `ordynariat:perf` maksymalnie 50 próbek:
`ttfBMs`, `domContentLoadedMs`, `firstContentfulPaintMs`, `loadEventEndMs`, `recordedAt`.
Zero danych osobowych i zero wysyłki na zewnątrz - zgodnie z AGENTS.md § 5.
Mediana jest widoczna w `/ustawienia` → „Stan aplikacji".

## 5. Zasady, których nie łamiemy

- Brak `<link rel="stylesheet">` do domen zewnętrznych i brak blokujących skryptów
  w `index.html`; motyw i skala tekstu są ustawiane przed pierwszym malowaniem
  (`applyEarlyPrefs`, inline skrypt w `index.html`).
- Preload tylko dwóch plików Poppins (400 latin i latin-ext); nie preloadujemy
  zasobów używanych dopiero po interakcji.
- Żaden widok poza `/plan` nie jest w initial chunku (trasy przez `() => import()`).
- Nowa zależność: sprawdź, do którego chunku trafiła (`dist/.vite/manifest.json`).
