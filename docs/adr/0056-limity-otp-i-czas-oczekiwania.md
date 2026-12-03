# ADR-0056: Limity OTP (progi) i komunikaty z czasem oczekiwania

- **Status:** Zatwierdzony
- **Data:** 2026-12-03
- **Decydenci:** właściciel produktu (zgłoszenie: użytkownicy blokowani komunikatem „Zbyt wiele żądań" bez informacji, na jak długo)
- **Dotyczy:** `apps/api/hooks/onRecordRequestOTPRequest.pb.js`, `apps/api/hooks/settings.pb.js`, `apps/api/migrations/1751008100_otp_rate_limits_raise.js`, `packages/shared/src/constants.ts`, `packages/api-client/src/http.ts`, `docs/architecture/auth-kontrakt.md`
- **Zastępuje progi z:** ADR-0003 (5 kodów/h per e-mail), `docs/architecture/auth-kontrakt.md` (20 i 30 żądań/h per IP)

## Kontekst

Pielgrzymi logują się z wspólnego Wi-Fi (jeden adres IP dla całej grupy) i często wpisują zły e-mail lub klikają „Wyślij kod" kilka razy. Dotychczasowe progi (20 żądań kodu i 30 weryfikacji na godzinę z jednego IP, 5 kodów na godzinę dla jednego e-maila) wyczerpywały się zbyt szybko i blokowały na do godziny, a użytkownik widział stały tekst „Spróbuj ponownie za chwilę" bez informacji, kiedy wrócić. PocketBase nie wysyła nagłówka `Retry-After` przy `429` z limitera IP, więc czasu nie da się odczytać z odpowiedzi.

## Decyzja

Zasada nadrzędna: **żadna blokada logowania nie trwa dłużej niż 1 minuta** (`OTP_MAX_WAIT_SECONDS = 60`), a progi są hojne.

1. **Progi (źródło prawdy: `packages/shared/src/constants.ts`; wartości domyślne hooków i migracji muszą się z nimi zgadzać):**

   | Zakres | Było | Jest |
   | --- | --- | --- |
   | IP — `request-otp` | 20 / 3600 s | **100 / 60 s** (`OTP_IP_REQUESTS_PER_WINDOW`) |
   | IP — `auth-with-otp` | 30 / 3600 s | **200 / 60 s** (`OTP_IP_VERIFY_PER_WINDOW`) |
   | E-mail — odstęp między kodami | 60 s | 60 s (bez zmiany, `OTP_RESEND_SECONDS`) |
   | E-mail — kody na godzinę | 5 | **60** (`OTP_MAX_PER_HOUR`; przy cooldownie 60 s i tak nieosiągalne, więc nie blokuje dłużej niż minutę) |
   | Próby wpisania kodu | 5 / 180 s | 5 / 180 s (rdzeń PocketBase, bez zmiany; po 5 błędach użytkownik prosi o nowy kod, nie czeka 180 s) |

   Nazwy zmiennych `PB_RATE_OTP_PER_HOUR` i `PB_RATE_AUTH_OTP_PER_HOUR` zostają dla zgodności wstecz, mimo że okno ma 60 s, nie godzinę.
2. **Komunikaty z czasem.** Hook per e-mail zwraca w treści `429` dokładną liczbę sekund do końca blokady („Odczekaj 42 s…"). Dla limitera IP (PocketBase nie wysyła `Retry-After`) klient pokazuje: „Odczekaj do 1 minuty".
3. **Nie zmieniamy bez nowego ADR:** progów z tabeli, okna 60 s ani zasady „maks. 1 minuta". Test `tests/unit/security/otp-limits-contract.spec.ts` pilnuje zgodności stałych, hooków, migracji i dokumentacji.

## Konsekwencje

### Pozytywne
- Wspólne Wi-Fi całej grupy mieści się w progu IP; użytkownik zawsze wie, ile czekać, i nigdy nie więcej niż minutę.

### Negatywne / koszty
- Krótkie okno i wyższe progi to szerszy margines dla zgadywania kodu i spamu. Łagodzą to: kod 6-cyfrowy z limitem 5 prób / 180 s (twardy, w rdzeniu PocketBase), ważność kodu 15 min, cooldown 60 s per e-mail (maks. 60 maili/h na adres) oraz alert nadużycia (15 żądań/h dla jednego adresu, R-08).
- Limiter IP nie zatrzyma powolnego ataku poniżej 100 żądań/min; ochroną jest limit prób kodu per `otpId`.

### Neutralne
- Wbudowana reguła PocketBase `*:auth` (2 żądania / 3 s per IP) zostaje bez zmian (blokada do 3 s).

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Wyłączenie limitera IP | Traci się jedyną ochronę przed zalewaniem endpointów OTP z jednego adresu |
| Własny middleware liczący IP i zwracający `Retry-After` | `routerUse` psuł wysyłkę maili OTP (`auth-kontrakt.md`); duży koszt dla jednego komunikatu |
| Podniesienie prób wpisania kodu | Wartość zahardkodowana w PocketBase; zwiększałaby ryzyko zgadnięcia kodu |

## Powiązane
ADR-0003, ADR-0011 § 4, `docs/architecture/auth-kontrakt.md`, `docs/architecture/operacje.md`
