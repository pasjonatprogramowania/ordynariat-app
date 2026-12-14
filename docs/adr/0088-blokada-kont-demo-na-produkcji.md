# ADR-0088: Blokada logowania demo na produkcji i w wydaniach produkcyjnych

- **Status:** Zatwierdzony
- **Data:** 2026-12-14
- **Zweryfikowano z kodem:** 2026-12-14 (aktualny stan w `docs/architecture/adr-current-state.md`)
- **Decydenci:** właściciel repozytorium, zespół bezpieczeństwa
- **Dotyczy:** [ADR-0047](0047-konta-demo-w-produkcji.md), [ADR-0030](0030-hardening-bezpieczenstwa-api.md) pkt 10, `apps/api/hooks/demoLogin.pb.js`, `apps/api/hooks/lib/otp-test-endpoint.js`, `.github/workflows/release.yml`, `tests/integration/otp-test-endpoint.test.mjs`

## Kontekst

[ADR-0047](0047-konta-demo-w-produkcji.md) zezwalał na publiczne logowanie do kont demo bez OTP na produkcji. W późniejszym hardeningu i testach bezpieczeństwa (`demoLogin.pb.js`, `otp-test-endpoint.js`, `release.yml`, `scripts/build-mobile.mjs`, `tests/integration/otp-test-endpoint.test.mjs`) kod i CI powróciły jednak do modelu z [ADR-0030](0030-hardening-bezpieczenstwa-api.md) pkt 10: endpoint demo jest wyłączony na produkcji, a przy starcie w `APP_ENV=production` konta demo są automatycznie degradowane.

## Decyzja

Zastępujemy [ADR-0047](0047-konta-demo-w-produkcji.md) i przyjmujemy zasadę obowiązującą w obecnym kodzie i testach:

1. Logowanie do kont demo bez OTP jest **zablokowane na produkcji (`APP_ENV=production`)** oraz w wydaniach produkcyjnych (`MOBILE_EXPECT_DEMO_ACCOUNTS: 'false'` w `release.yml`), zwracając `404` przez guard `isOtpTestEndpointEnabled` z `apps/api/hooks/lib/otp-test-endpoint.js`.
2. Endpoint demo działa wyłącznie w środowiskach `development` / `local` / `test` przy jawnie włączonych zmiennych `OTP_TEST_ENDPOINT_ENABLED=true` i `DEMO_LOGIN_ENABLED=true`.
3. `onBootstrap` automatycznie degraduje ewentualne konta demo, jeśli serwer uruchomi się z `APP_ENV=production`.

## Konsekwencje

### Pozytywne

- Eliminacja ryzyka przejęcia kont demonstracyjnych bez OTP na serwerze produkcyjnym.
- Pełna zgodność ADR z aktualnym kodem, `tests/integration/otp-test-endpoint.test.mjs` i `release.yml`.

### Negatywne / koszty

- Na środowisku produkcyjnym nie ma przycisku „Zaloguj jako demo” — przegląd wymaga normalnego kodu OTP albo osobnego środowiska staging/dev.

### Neutralne

- Zachowano zachowanie z [ADR-0029](0029-demo-pielgrzym-wszystkie-pielgrzymki.md) (`demo_all_pilgrimages`) dla środowisk testowych i developerskich.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Wdrożenie kodu ADR-0047 i włączenie kont demo bez OTP na produkcji | Osłabiłoby zabezpieczenia przed nieautoryzowanym dostępem na produkcji i złamało istniejące testy `otp-test-endpoint.test.mjs` |
| Usunięcie kont demo nawet w środowiskach lokalnych i E2E | Utrudniłoby szybki podgląd dev oraz powtarzalne testy automatyczne |

## Powiązane

- Issues: #498, #477
- Dokumentacja: `docs/architecture/operacje.md`, `docs/architecture/adr-current-state.md`
