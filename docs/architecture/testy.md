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
| `node scripts/model-matrix.mjs --backend wasm --json matrix.json` | macierz modeli asystenta (#463): tabela na stdout, raport JSON, kod 1 przy rozbieżności | `npm ci`, Node ≥ 22.18 |

## Macierz modeli asystenta (#463)

Macierz modeli `small` / `standard` / `medium` i backendów (WebGPU f16, WASM) z
[ADR-0083](../adr/0083-wieksze-modele-onnx-i-macierz-wsparcia.md) i
[ADR-0091](../adr/0091-maly-qwen-tylko-webgpu-f16.md) liczy `packages/shared/src/localModelMatrix.ts`
z tych samych funkcji, których używa aplikacja (`isLocalModelSupported`, `localModelLoadPlan`,
`assessModelCompatibility`). Profile odwzorowują Chromium z WebGPU f16, `--disable-gpu`, WebGPU bez
`shader-f16`, emulację Pixel 7 i telefon z 3 GB RAM. Oczekiwanie (pomiar z 2026-12-12): na GPU
wszystkie trzy modele działają; na WASM `standard` i `medium` działają, a `small` zatrzymuje guard.

- Test `localModelMatrix.test.ts` (projekt `shared`) i `tests/unit/model-matrix` działają w zwykłym
  `npm run test` i nie pobierają wag.
- Opcje skryptu: `--backend gpu|wasm` (bez flagi oba), `--model` (można powtórzyć), `--json <plik>`.
- Pomiar na żywo (pobranie ok. 3 GB, TTFT, pamięć) nie jest zautomatyzowany: wykonuje się ręcznie
  w aplikacji na urządzeniu, a wynik dopisuje do #368.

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

## Ograniczenia i dług techniczny

| Obszar | Stan | Następny krok |
| --- | --- | --- |
| Pokrycie `apps/api/hooks` | Hooki działają w JSVM PocketBase — V8 coverage nie jest dostępny. Pokrycie behawioralne zapewniają testy integracyjne. | Osobne narzędzie/ADR, jeśli próg liniowy dla hooków ma być egzekwowany. |
| E2E w CI | Stos compose z Caddy jest gotowy (Z-16), a CI seeduje dane i konta. W Chromium aktywne są OTP, zapis, offline, axe, smoke/security i panel admina; Pixel 7 pokrywa `mobile` i `smoke`. WebKit i mobile-safari (iPhone 13) działają w osobnym workflow `e2e-webkit.yml` (cron tygodniowo, ręcznie, PR z etykietą `test:webkit`), poza bramką PR. Poza bramką pozostają scenariusze czatu E2EE i czatu v2 wymagające demo-login (#395). Pomiary wydajności tras robi Lighthouse CI (job `lighthouse`), a nie E2E. | Objąć wymagane skipy gate'em, który failuje przy pominięciu (AT-02). |
| Fikstura a model | Fikstura rośnie razem z modelem; brak pola zatrzymuje seed (zamierzone). | Aktualizować fiksturę w tym samym PR co migrację. |
| Nieużywane klucze i18n | 59 kluczy z przyszłych zadań ma jawną rezerwę w `tests/unit/i18n/keys.spec.ts`; nowy martwy klucz failuje. | Właściciele F-07/Z-12/E3-* usuwają wpisy po dowiezieniu funkcji. |
