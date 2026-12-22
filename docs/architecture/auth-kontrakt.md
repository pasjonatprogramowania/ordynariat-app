# Kontrakt uwierzytelniania OTP (uzupełnienie ADR-0003, realizacja B-07–B-09)

> **Nie zmieniaj progów bez nowego ADR.** Zasada: żadna blokada logowania nie
> trwa dłużej niż 1 minuta, a limity są hojne (wspólne Wi-Fi grupy). Uzasadnienie:
> [ADR-0056](../adr/0056-limity-otp-i-czas-oczekiwania.md). Test
> `tests/unit/security/otp-limits-contract.spec.ts` failuje przy rozjeździe
> stałych, hooków, migracji i tego dokumentu.

## Limity per e-mail (egzekwuje hook, nie UI)

| Okno | Limit | Odpowiedź po przekroczeniu |
| --- | --- | --- |
| 60 s (konfigurowalne `OTP_COOLDOWN_SECONDS`) | 1 wysyłka kodu | `429` „Odczekaj N s i poproś o nowy kod…” (dokładny czas) |
| 3600 s (konfigurowalne `OTP_MAX_PER_HOUR`) | 60 wysyłek kodu (nieosiągalne przy cooldownie 60 s) | `429` „Odczekaj N s i poproś o nowy kod.” |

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
| IP / 60 s | 100 żądań `request-otp` i 200 żądań `auth-with-otp` | `PB_RATE_OTP_PER_HOUR` (100) / `PB_RATE_AUTH_OTP_PER_HOUR` (200), nazwy historyczne, okno 60 s | `429` `{"message":"Too Many Requests."}` |

- Limiter jest domyślnie WYŁĄCZONY (`rateLimits.enabled = false`); włącza go
  hook `apps/api/hooks/settings.pb.js`, który dokłada reguły `*:requestOTP`
  i `*:authWithOTP` (`duration 60`, `maxRequests = PB_RATE_OTP_PER_HOUR` / `PB_RATE_AUTH_OTP_PER_HOUR`; domyślnie 100 i 200).
- Wariant: `onBootstrap` w `apps/api/hooks/settings.pb.js`, ALE z `e.next()`
  NA POCZĄTKU handlera (dostęp do bazy przed `e.next()` jest nielegalny —
  panikuje na poziomie Go, try/catch tego nie łapie, serwer ginie; po `e.next()`
  DAO jest gotowe). `onServe` nie istnieje w JSVM 0.40.5, a `routerUse` odpada
  (globalny middleware psuł wysyłkę maili OTP).
- Próg hojny celowo (wspólne WiFi, ADR-0056); ochrona przed spamem to cooldown per e-mail i limit 5 prób kodu.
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

`SMTP_HOST`, `SMTP_PORT` (domyślnie 587), `SMTP_TLS` (`true` = TLS od początku,
port 465; `false` = STARTTLS, port 587; puste = wybór po porcie — 465 → `true`,
inny → `false`; [ADR-0119](../adr/0119-dostawca-poczty-otp.md)),
`SMTP_USERNAME`, `SMTP_PASSWORD`, `MAIL_FROM`,
`MAIL_FROM_NAME`, `PB_ENCRYPTION_KEY` (szyfrowanie ustawień w bazie;
utrata = utrata konfiguracji SMTP), `OTP_COOLDOWN_SECONDS` (60),
`OTP_MAX_PER_HOUR` (60), `PB_RATE_OTP_PER_HOUR` (100, limiter per IP, okno 60 s), `PB_RATE_AUTH_OTP_PER_HOUR` (200),
`OTP_IP_SALT` (sól skrótu IP), `CONSENT_VERSION`
(domyślnie `2026-01` — wersja treści klauzuli, nie aplikacji).
