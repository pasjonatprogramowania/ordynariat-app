# Kontrakt uwierzytelniania OTP (uzupełnienie ADR-0003, realizacja B-07–B-09)

## Limity per e-mail (egzekwuje hook, nie UI)

| Okno | Limit | Odpowiedź po przekroczeniu |
| --- | --- | --- |
| 60 s (konfigurowalne `OTP_COOLDOWN_SECONDS`) | 1 wysyłka kodu | `429` „Zbyt wiele żądań o kod. Użyj kodu z poprzedniej wiadomości." |
| 3600 s (konfigurowalne `OTP_MAX_PER_HOUR`) | 5 wysyłek kodu | `429` „Wykorzystano limit kodów na tę godzinę. Spróbuj później." |

- Licznikiem są wiersze `email_messages` (`template = "otp"`); wiersz powstaje
  PRZED wysyłką, więc awaria SMTP też jest zliczana.
- Limit nie blokuje rejestracji konta (B-07): nowe konto powstaje, nawet gdy
  samo żądanie kodu zostanie odrzucone limitem.
- Weryfikacja kodu ma własny limit wbudowany: 5 prób / 180 s (niekonfigurowalny).
- UI pokazuje odliczanie 60 s z `OTP_RESEND_SECONDS` (`packages/shared`) —
  to wygoda, nie zabezpieczenie; źródłem prawdy jest hook.

## Wbudowane reguły PB (aktywne razem z `settings.pb.js`)

Włączenie `rateLimits` aktywuje też reguły domyślne PocketBase — w tym
`*:auth` (2 żądania / 3 s z jednego IP, dotyczy każdego logowania:
`auth-with-password` i `auth-with-otp`). To zamierzona ochrona brute-force,
nie błąd: pojedynczy człowiek nigdy nie loguje się 3× w 3 s. Skutek
uboczny: skrypty i testy logujące się seriami (seed, eksport, helpery
testowe) muszą przy 429 czekać na koniec okna i ponawiać (`_auth.mjs`,
`seed.mjs`, `export.mjs` tak robią — maks. ~5 s BACKOFF, tylko dla 429).

## Limiter per IP (wbudowany, egzekwuje PocketBase)

| Zakres | Próg | Zmienna | Odpowiedź po przekroczeniu |
| --- | --- | --- | --- |
| IP / 3600 s | 20 żądań `request-otp` i 30 żądań `auth-with-otp` | `PB_RATE_OTP_PER_HOUR` (20) / `PB_RATE_AUTH_OTP_PER_HOUR` (30) | `429` `{"message":"Too Many Requests."}` |

- Limiter jest domyślnie WYŁĄCZONY (`rateLimits.enabled = false`); włącza go
  hook `apps/api/hooks/settings.pb.js`, który dokłada reguły `*:requestOTP`
  i `*:authWithOTP` (`duration 3600`, `maxRequests = PB_RATE_OTP_PER_HOUR` / `PB_RATE_AUTH_OTP_PER_HOUR`; domyślnie 20 i 30).
- Wariant: `onBootstrap` w `apps/api/hooks/settings.pb.js`, ALE z `e.next()`
  NA POCZĄTKU handlera (dostęp do bazy przed `e.next()` jest nielegalny —
  panikuje na poziomie Go, try/catch tego nie łapie, serwer ginie; po `e.next()`
  DAO jest gotowe). `onServe` nie istnieje w JSVM 0.40.5, a `routerUse` odpada
  (globalny middleware psuł wysyłkę maili OTP).
- Próg hojny celowo (wspólne WiFi); ochrona przed spamem to limity per e-mail powyżej.
- Off-by-one implementacji: limiter przepuszcza `maxRequests + 1` żądań.
- Weryfikacja: `node --test tests/integration/rate-limit-ip.test.mjs`
  (serwer z `PB_RATE_OTP_PER_HOUR=2`, `OTP_COOLDOWN_SECONDS=0`: 4 żądania
  z różnych adresów → `200,200,200,429` — dowód, że limit jest per IP).

## Przepływ

1. `POST /api/collections/users/request-otp` `{ email }` → `200 { otpId }`
   (identyczna odpowiedź dla znanego i nieznanego adresu — brak enumeracji kont).
2. Hook zakłada konto (`role = "user"`, `consent_marketing = false`,
   `verified = true`, e-mail małymi literami) albo zostawia istniejące
   (roli `admin` nigdy nie nadpisuje).
3. E-mail z kodem (szablon `apps/api/hooks/templates/otp-pl.txt`):
   kod w treści, `{OTP}` + `{OTP_ID}`, zero linków, „jeśli to nie Ty, zignoruj".
4. `POST /api/collections/users/auth-with-otp` `{ otpId, password: <6 cyfr> }`
   → `{ token, record }`.

## Zmienne środowiskowe

`SMTP_HOST`, `SMTP_PORT` (domyślnie 587), `SMTP_TLS` (`true`, dla lokalnych
sinków testowych `false`), `SMTP_USERNAME`, `SMTP_PASSWORD`, `MAIL_FROM`,
`MAIL_FROM_NAME`, `PB_ENCRYPTION_KEY` (szyfrowanie ustawień w bazie;
utrata = utrata konfiguracji SMTP), `OTP_COOLDOWN_SECONDS` (60),
`OTP_MAX_PER_HOUR` (5), `PB_RATE_OTP_PER_HOUR` (20, limiter per IP), `PB_RATE_AUTH_OTP_PER_HOUR` (30),
`OTP_IP_SALT` (sól skrótu IP), `CONSENT_VERSION`
(domyślnie `2026-01` — wersja treści klauzuli, nie aplikacji).
