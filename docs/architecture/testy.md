# Strategia testów

Dokument opisuje piramidę testów z [ADR-0006](../adr/0006-strategia-testow.md) i sposób
jej realizacji w repozytorium. Aktualizacja: 2026-10-25 (pakiet Z-18).

## Poziomy

| Poziom | Narzędzie | Katalog | Dane | Czas |
| --- | --- | --- | --- | --- |
| 1. Jednostkowe | Vitest, środowisko `node` | `packages/shared/src`, `tests/factories`, `tests/unit`, `scripts/__tests__` | fabryki (`tests/factories`) | < 10 s |
| 2. Komponentowe | Vitest + `happy-dom` + `@vue/test-utils` | `apps/web/src`, `apps/admin/src`, `packages/ui/src` | fabryki + atrapy przeglądarki | < 30 s |
| 3. Kontraktowe | Vitest + MSW 3 | `packages/api-client/src/__tests__` | handlery `tests/mocks` | < 10 s |
| 4. Integracyjne | `node:test` + Vitest + PocketBase 0.40.5 | `tests/integration` | fikstura `tests/fixtures/seed.fixture.json` | < 2 min |
| 5. E2E | Playwright (Chromium, WebKit, mobile Safari) | `tests/e2e` | fikstura seeda + konta `example.com` | < 10 min |
| 6. Wydajność / a11y | Lighthouse CI, axe-core w Playwright | `tests/lighthouse`, `tests/e2e/a11y.spec.ts` | fikstura seeda | < 10 min |

## Komendy

| Komenda | Co uruchamia | Wymaga |
| --- | --- | --- |
| `npm run test` | cztery projekty Vitest + projekt `unit` (bez Dockera i sieci) | `npm ci` |
| `npm run test -- --project shared` | jeden projekt Vitest | `npm ci` |
| `npm run test:watch` | tryb watch | `npm ci` |
| `npm run test:coverage` | pokrycie v8 + bramka `scripts/check-coverage.mjs` | `npm ci` |
| `npm run test:integration` | `node:test` (pliki `*.test.mjs`) + Vitest (`vitest.integration.config.ts`); harness startuje świeży PocketBase na porcie 8091 | binarka `PB_BIN` (0.40.5) |
| `npm run test:e2e` | Playwright | pełny stos (web + admin + API + Caddy) |
| `node scripts/check-seeds.mjs` | skan PII i sekretów | `npm ci` |
| `node scripts/check-mocks-vs-api.mjs` | zgodność fikstur MSW z API | działające API + konto admina |

## Fabryki czy fikstury

- **Fabryki** (`tests/factories`) — dane jednorazowe do testów jednostkowych i
  komponentowych. Deterministyczne dzięki `seed(42)`; każde wywołanie ma unikalny
  numer, więc e-maile i slugi się nie powtarzają.
- **Fikstury** (`tests/fixtures/seed.fixture.json`) — jedno źródło danych dla seeda
  deweloperskiego, testów integracyjnych i E2E. Zmiana modelu wymaga aktualizacji
  fikstury; walidacja zod (`apps/api/seed/fixture-schema.mjs`) zatrzymuje seed
  z błędem wskazującym pole.
- Kod produkcyjny **nie importuje** fikstur ani fabryk.

## Dane

- Wyłącznie fikcyjne: domeny `example.com` / `example.org` / `example.net`, nazwiska
  „Przykładowy/Przykładowa”, telefony w zakresie `500–599`, adres `ul. Przykładowa`.
- `healthNotes` i `pesel` w fabrykach są domyślnie `null` (minimalizacja — ADR-0010).
- Skan `scripts/check-seeds.mjs` blokuje PESEL (z sumą kontrolną), e-maile poza
  dozwolonymi domenami, telefony poza zakresem fikstur i typowe wzorce sekretów.
  Trafienia są maskowane w logach.

## Zasady

- Testy nie wychodzą do sieci: MSW w trybie `onUnhandledFrame: 'error'`, e-mail przez
  atrapę (`/api/ordynariat/test/last-otp`), zegar wstrzykiwany.
- Test reguł dostępu jest obowiązkowy dla każdej kolekcji; test negatywny jest
  ważniejszy od pozytywnego (ADR-0006 pkt 2).
- Test musi umieć failować (ADR-0006 pkt 10) — zakaz `expect(true).toBe(true)`.
- E2E używa wyłącznie `data-testid` i warunków (`toBeVisible`, `toHaveURL`); zakaz
  `sleep` / `waitForTimeout`.
- Migracje przechodzą na czystej bazie; snapshot porównuje `scripts/check-migrations.mjs`.

## Testy obciążeniowe (k6)

Scenariusze `steady` i `burst` w [`tests/load/`](../../tests/load/README.md) mierzą
stos pod obciążeniem wielu pielgrzymów; progi SLA (percentyle, odsetek błędów, zero
5xx) siedzą w `common.js`. k6 jest zewnętrznym obrazem `grafana/k6` / binarką, **nie**
zależnością `npm`. Workflow [`.github/workflows/load-test.yml`](../../.github/workflows/load-test.yml)
uruchamia się wyłącznie ręcznie (`workflow_dispatch`), nigdy na PR ani push.
Decyzja: [ADR-0111](../adr/0111-testy-obciazeniowe-k6-i-bramki-sla.md).

## Ograniczenia i dług techniczny

| Obszar | Stan | Następny krok |
| --- | --- | --- |
| Pokrycie `apps/api/hooks` | Hooki działają w JSVM PocketBase — V8 coverage nie jest dostępny. Pokrycie behawioralne zapewniają testy integracyjne. | Osobne narzędzie/ADR, jeśli próg liniowy dla hooków ma być egzekwowany. |
| E2E w CI | Stos compose z Caddy jest gotowy (Z-16), a CI seeduje dane i konta. W Chromium aktywne są OTP, zapis, offline, axe, smoke/security i panel admina; Pixel 7 pokrywa `mobile` i `smoke`. WebKit i mobile-safari (iPhone 13) działają w osobnym workflow `e2e-webkit.yml` (cron tygodniowo, ręcznie, PR z etykietą `test:webkit`), poza bramką PR. Poza bramką pozostają scenariusze czatu E2EE i czatu v2 wymagające demo-login (#395). Pomiary wydajności tras robi Lighthouse CI (job `lighthouse`), a nie E2E. | Objąć wymagane skipy gate'em, który failuje przy pominięciu (AT-02). |
| Fikstura a model | Fikstura rośnie razem z modelem; brak pola zatrzymuje seed (zamierzone). | Aktualizować fiksturę w tym samym PR co migrację. |
| Nieużywane klucze i18n | 59 kluczy z przyszłych zadań ma jawną rezerwę w `tests/unit/i18n/keys.spec.ts`; nowy martwy klucz failuje. | Właściciele F-07/Z-12/E3-* usuwają wpisy po dowiezieniu funkcji. |
