# S-01 — Testowy endpoint OTP uzależniony tylko od `APP_ENV`

- **Severity:** CRITICAL
- **Priorytet:** P0
- **Warstwa:** api, infra
- **Wymaga ADR:** tak — [ADR-0035](../../../adr/0035-audyt-bezpieczenstwa.md)
- **Etykiety:** `security`, `api`, `P0`

## Problem

`GET /api/ordynariat/test/last-otp?email=...` zwraca aktualny kod OTP i
`otpId` **bez uwierzytelnienia**. Endpoint jest rejestrowany, gdy `APP_ENV`
jest w allowliście `development/local/test`. `.env.example` ustawia
`APP_ENV=development`, a `docker-compose.yml` używa `production` tylko wtedy,
gdy zmiennej brak. Operator, który skopiuje szablon, uruchamia publiczny
endpoint.

Scenariusz: atakujący wywołuje `request-otp` na adres organizatora, czyta kod
z `last-otp`, loguje się `auth-with-otp` i przejmuje konto (w tym
superadmina). Ten sam mechanizm dotyczy `last-deletion-code` i (przy
`DEMO_LOGIN_ENABLED=true`) `demo-login` z kodem `12345`.

## Dowody

| Miejsce | Co pokazuje |
| --- | --- |
| `apps/api/hooks/onRecordRequestOTPRequest.pb.js:309-336` | route `last-otp` pod bramką `isOtpTestEndpointEnabled(APP_ENV)` |
| `apps/api/hooks/lib/otp-test-endpoint.js:7-12` | allowlista `development/local/test` |
| `.env.example:58` | `APP_ENV=development` |
| `infra/docker/docker-compose.yml:32` | `APP_ENV: '${APP_ENV:-production}'` — wartość z `.env` wygrywa |
| `apps/api/hooks/demoLogin.pb.js:11-17` | demo wymaga `APP_ENV` + `DEMO_LOGIN_ENABLED` |
| `.env.staging.example:63` | `DEMO_LOGIN_ENABLED=true` |

**Pewność:** potwierdzone kodem; realność zależy od produkcyjnego `.env`.

## Zakres

- [ ] Wymagać drugiej, jawnej flagi `OTP_TEST_ENDPOINT_ENABLED=true` (albo
      równoważnej) **oprócz** `APP_ENV` z allowlisty.
- [ ] Odrzucać endpoint, gdy `APP_ADDRESS` jest publiczny/HTTPS (dodatkowa
      bramka).
- [ ] `.env.example`: `APP_ENV=production` lub puste, z komentarzem, że dev
      ustawia lokalnie.
- [ ] `docker-entrypoint.sh`: przy profilu produkcyjnym odrzucać
      `APP_ENV != production`; nie tylko ostrzegać.
- [ ] Analogicznie `last-deletion-code`; `demo-login` wymaga obu flag i
      degradacji kont demo w produkcji.
- [ ] Dodać test integracyjny: `APP_ENV=production` → 404 dla `last-otp`,
      `demo-login`, `last-deletion-code`.
- [ ] Dodać test: `APP_ENV=development` bez drugiej flagi → 404.

## Kryteria akceptacji

- [ ] Produkcyjny profil nie rejestruje żadnego testowego endpointu OTP.
- [ ] `APP_ENV=development` bez `OTP_TEST_ENDPOINT_ENABLED` nie wystawia
      `last-otp`.
- [ ] Test negatywny w CI przechodzi.
- [ ] Dokumentacja wdrożenia mówi, jak włączyć endpoint tylko lokalnie.

## Ryzyka

- Sama zmiana `.env.example` nie wystarczy — operator może mieć stary `.env`.
- Nie logować kodów OTP w odpowiedzi błędu ani w logach.
