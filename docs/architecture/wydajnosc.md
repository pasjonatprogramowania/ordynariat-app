# Wydajność i cache PWA

Dokument opisuje, co aplikacja pielgrzyma trzyma na urządzeniu, na jak długo
i dlaczego. Źródło decyzji: [ADR-0005](../adr/0005-pwa-offline-first.md),
[ADR-0010](../adr/0010-lokalizacja-bezpieczenstwo-danych.md),
[ADR-0016](../adr/0016-lokalne-fonty-i-ikony.md).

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
| Poppins 400/500/600/700, `latin` + `latin-ext` | 8 × `woff2` | ok. 54 kB |
| Material Design Icons (`mdi-v7`) | 1 × `woff2` | ok. 403 kB |

Razem ok. **457 kB** — powyżej orientacyjnego budżetu 400 kB z P-02.
Ikony to pełny font MDI dostarczany z `@quasar/extras`; podział na używane
glify wymaga narzędzia do subsektyzacji i osobnego zadania (ADR-0016).
Poppins jest w podzbiorach `latin` i `latin-ext` — bez devanagari.

## Budżety (bramka CI)

| Metryka | Limit | Gdzie sprawdzane |
| --- | --- | --- |
| Initial JS | < 250 kB gzip | P-08 / Lighthouse CI |
| LCP na 4G | < 2,5 s | P-08 / Lighthouse CI |
| CLS | < 0,1 | P-08 / Lighthouse CI |
| TTI | < 3,5 s | P-08 / Lighthouse CI |
| Precache zawiera JS, CSS i `woff2` | wymagane | `scripts/check-pwa-build.mjs` |

Lokalna bramka PWA:

```bash
npm run build -w @ordynariat/web
node scripts/check-pwa-build.mjs
```

## Testy

```bash
npm run test -w @ordynariat/web -- runtimeCaching
npm run test -w @ordynariat/web -- fonts
npm run test -w @ordynariat/api-client -- writeQueue
```
