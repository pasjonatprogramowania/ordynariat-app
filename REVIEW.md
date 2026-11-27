# REVIEW.md

Czytaj z gałęzi bazowej (`git show master:REVIEW.md`), nigdy z working diff.
Każde znalezisko wymaga `file:line` oraz `Why flagged`.
Tagi ważności: `Important` (do naprawy), `Nit` (max 5 na review), `Pre-existing` (nie blokować autora).
Limit rund review: max 3 rundy → stop i eskalacja do człowieka.

## What Failure Looks Like

- Zmiana kolekcji lub reguł PocketBase (`apps/api/migrations/`, `apps/api/hooks/`) bez testu reguł dostępu (w tym negatywnego „A nie widzi danych B").
- Logowanie hasłem zamiast kodu OTP na e-mail albo wyciek OTP, pełnego e-maila lub sekretu do logów (brak `redact`/`maskEmail`).
- `v-html` na treści użytkownika (XSS), `any`/`as` w TypeScript, bezpośrednie `fetch`/`pb.collection` w komponencie Vue zamiast `packages/api-client`, heksy kolorów zamiast tokenów CSS.
- Zmiana schematu rekordów lub cache offline (`CACHE_SCHEMA_VERSION`) łamiąca odczyt starszych danych lokalnych.
- Zmiany w `src-cordova/` poza gałęzią `feat/android-cordova`.
- Regresje mobile-first: elementy dotykowe < 44×44 px (`dense`/`size="sm"`), poziomy scroll na 360×640, brak `env(safe-area-inset-bottom)` w stopce lub dolnej nawigacji.
- Zmiana zachowania bez testu lub pominięcie E2E dla zmiany UI/API; dodawanie `sleep`/`waitForTimeout`/`test.skip` w testach.

## Risk Tiers

- **Niskie** (dokumentacja, teksty i18n, zmiany addytywne bez wpływu na auth/dane): zielone sprawdzenia automatyczne.
- **Średnie/Wysokie** (OTP/auth, reguły PocketBase i migracje, RODO/zgody/retencja, PWA/cache offline, CSP/Caddy/CI, Cordova): wymagana akceptacja człowieka.

## Skip

- `package-lock.json`, `apps/api/content/catalog.generated.json`, `apps/api/content/source/`, `src-cordova/www`, `legacy/`, `docs/recon/`.
- Formatowanie i reguły pilnowane przez ESLint/Prettier.
