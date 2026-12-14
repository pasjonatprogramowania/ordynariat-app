# ADR-0035: Audyt bezpieczeństwa przed produkcją — bramka i zakres napraw

- **Status:** Zatwierdzony
- **Data:** 2026-11-06
- **Decydenci:** właściciel produktu, zespół bezpieczeństwa
- **Dotyczy:** `apps/api`, `apps/web`, `apps/admin`, `packages/api-client`, `infra/`, `src-cordova`, [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md), [ADR-0030](0030-hardening-bezpieczenstwa-api.md), [ADR-0033](0033-android-audit.md)

## Kontekst

Przed przygotowaniem wersji produkcyjnej (web + panel organizatora + APK)
wykonaliśmy audyt bezpieczeństwa w trzech niezależnych obszarach:

1. **Auth/OTP/autoryzacja** — reguły PocketBase, endpointy niestandardowe,
   sesje, IDOR, role, limity.
2. **Web/XSS/CSRF/linki** — `v-html`, DOMPurify, treści redaktora, URL-e,
   InAppBrowser, CSP, localStorage, udostępnianie.
3. **Infra/Android/łańcuch dostaw** — sekrety, Caddy/Docker, manifest,
   uprawnienia, GitHub Actions, zależności, backup.

Audyty były **read-only**: bez zmian w kodzie, bez testów penetracyjnych i bez
dostępu do produkcyjnego `.env`/serwera. Każde znalezisko ma dowód w kodzie lub
konfiguracji; część wymaga potwierdzenia runtime.

Wynik: aplikacja **nie jest gotowa do produkcji**. Najpoważniejsze ryzyko to
publiczny testowy endpoint OTP przy `APP_ENV=development`, który pozwala
przejąć dowolne konto, w tym administratora. Obok tego występują luki w
regułach dostępu, XSS w treściach administracyjnych, brak unieważniania sesji
i problemy w łańcuchu dostaw/wdrożeniu.

## Decyzja

Przyjmujemy, że **wydanie produkcyjne jest zablokowane do zamknięcia issue
S-01..S-12** z `docs/backlog/issues/2026-11-06-security-audit/`. Kolejność:

1. **S-01 (krytyczne)** — natychmiast, przed jakimkolwiek publicznym
   wdrożeniem.
2. **S-02..S-07 (wysokie)** — przed pierwszym realnym użytkownikiem.
3. **S-08..S-12 (średnie/niskie)** — przed lub w trakcie hardeningu, ale
   S-08/S-09/S-10 dotyczą danych i wdrożenia, więc przed produkcją.

Zasady:

1. **Testowe endpointy OTP nie mogą zależeć wyłącznie od `APP_ENV`.**
   Wymagana jest druga, jawna flaga (np. `OTP_TEST_ENDPOINT_ENABLED`) oraz
   odrzucenie, gdy adres publiczny/HTTPS; `.env.example` nie może domyślnie
   ustawiać `APP_ENV=development`.
2. **Rejestracja kont wyłącznie przez OTP/superusera.** Publiczne
   `users.createRule` musi być wyłączone; pola `consent_marketing`, `name`,
   `phone` nie mogą być ustawiane anonimowo.
3. **Walidacja URL po stronie serwera.** `file_url`, `icon`, `endpoint` i inne
   pola trafiające do `href`/`src`/`innerHTML` mają schemat i whitelistę;
   klient nie jest jedyną bramką.
4. **Brak CSP w APK = brak drugiej linii obrony.** A-08 (CSP/HTTPS/cleartext)
   jest warunkiem uznania luk XSS za zamknięte w wersji Android.
5. **Reguły dostępu są per pielgrzymka.** `data_requests`, `security_events`,
   `retention_reports` i pula kont bez przypisania nie mogą być globalnie
   widoczne dla admina innej pielgrzymki.
6. **Sesja musi mieć unieważnienie.** Token 30-dniowy w `localStorage` bez
   server-side revoke nie spełnia wymagań przy kradzieży; potrzebny endpoint
   „wyloguj wszystkie urządzenia”/rotacja `tokenKey` i krótszy czas życia.
7. **Wdrożenie i łańcuch dostaw są częścią bezpieczeństwa.** Tagi Git nie mogą
   być wstrzykiwane do poleceń SSH; obrazy muszą być skanowane przed push;
   akcje pinowane SHA; backupy szyfrowane i offsite.
8. **Każda poprawka ma test negatywny.** „Nie widzi”, „nie może”, „odrzucone”
   musi być pokryte testem integracyjnym/reguł dostępu, nie tylko opisem.

## Znaleziska i przypisane issue

| ID | Severity | Obszar | Znalezisko | Issue |
| --- | --- | --- | --- | --- |
| S-01 | CRITICAL | OTP | Testowy endpoint `last-otp` działa przy `APP_ENV=development` z `.env.example`; brak drugiej flagi → przejęcie dowolnego konta | [S-01](../backlog/issues/2026-11-06-security-audit/S-01-testowy-endpoint-otp.md) |
| S-02 | HIGH | Konta | Publiczne `users.createRule=""` — anonimowe konta, enumeracja e-maili, fałszywa zgoda marketingowa | [S-02](../backlog/issues/2026-11-06-security-audit/S-02-publiczna-rejestracja.md) |
| S-03 | HIGH | XSS | Stored XSS przez `pilgrimage_documents.file_url` i `map_points.icon`; brak walidacji serwerowej, APK bez CSP | [S-03](../backlog/issues/2026-11-06-security-audit/S-03-stored-xss.md) |
| S-04 | HIGH | Treści | Szkice `pilgrimage_documents` widoczne dla pielgrzyma, bo reguła `USER_OF` nie ma `is_published` | [S-04](../backlog/issues/2026-11-06-security-audit/S-04-szkice-dokumentow.md) |
| S-05 | HIGH | RODO | `data_requests`/`security_events`/`retention_reports` globalnie czytelne dla każdego admina | [S-05](../backlog/issues/2026-11-06-security-audit/S-05-rodo-cross-tenant.md) |
| S-06 | HIGH | Konta | `DELETE /users/{id}` omija dwuetapowe usuwanie, nie loguje, zostawia dane uczestnika, pozwala superadminowi usunąć siebie | [S-06](../backlog/issues/2026-11-06-security-audit/S-06-usuwanie-konta.md) |
| S-07 | HIGH | Sesja | Brak serwerowego unieważnienia sesji; token 30 dni, odświeżany w ostatnich 7 dniach | [S-07](../backlog/issues/2026-11-06-security-audit/S-07-uniewaznianie-sesji.md) |
| S-08 | HIGH | Backup | Backupy produkcyjne domyślnie jawne (age `REPLACE_ME`), brak offsite | [S-08](../backlog/issues/2026-11-06-security-audit/S-08-backup-szyfrowanie.md) |
| S-09 | HIGH | Staging | Publikacja PB na `8091` omija Caddy/Basic Auth; `PB_WORKER_PASSWORD` to superuser | [S-09](../backlog/issues/2026-11-06-security-audit/S-09-staging-port-superuser.md) |
| S-10 | HIGH | Supply chain | Wstrzyknięcie poleceń przez tag w deploy; Trivy po push; akcje na tagach | [S-10](../backlog/issues/2026-11-06-security-audit/S-10-lancuch-dostaw.md) |
| S-11 | MEDIUM | OTP | Wyścig limitów OTP (TOCTOU), lockout ofiary, monitoring `otp_abuse` nieosiągalny | [S-11](../backlog/issues/2026-11-06-security-audit/S-11-limity-otp.md) |
| S-12 | MEDIUM | Input | CSV injection, blind SSRF przez `push_subscriptions.endpoint`, GET `log-export` zmienia stan; drobne hardeningi | [S-12](../backlog/issues/2026-11-06-security-audit/S-12-input-hardening.md) |

### Co sprawdzono i jest OK

- Brak `v-html` w kodzie produkcyjnym; treści renderowane jako tekst,
  `RichText.vue` nieużywany.
- Linki zewnętrzne mają `rel="noopener noreferrer"`; InAppBrowser przepuszcza
  tylko `http(s)`, nie `javascript:`/`intent:`.
- Caddy blokuje `/_/`, `_superusers`, `_otps`, `/api/settings*`,
  `/api/backups*`; HSTS, CSP bez `unsafe-inline` dla skryptów, log bez
  `Authorization` i query.
- Brak cookie auth → klasyczny CSRF nie ma wektora; token wyłącznie w
  `Authorization`.
- OTP: 6 cyfr/15 min, cooldown 60 s, limity per e-mail/IP, lockout po 5
  próbach, brak kodu w odpowiedzi/logach.
- Reguły IDOR uczestników i administracji pielgrzymki działają w testach
  penetracyjnych; `users-guard` blokuje eskalację roli.
- Sekrety `.env` poza gitem; `PB_SHA256` wymagane; API/push-worker/nginx jako
  użytkownicy nieuprzywilejowani.
- Eksport RODO zawiera wyłącznie dane zalogowanego użytkownika; `PublicExport`
  usuwa `password`/`tokenKey`.

## Konsekwencje

### Pozytywne

- Mamy jawną, priorytetową listę luk z dowodami i testami negatywnymi.
- Najpoważniejszy wektor (testowy OTP) jest nazwany wprost i ma natychmiastową
  bramkę, zamiast czekać na audyt zewnętrzny.
- Rozdzielamy luki aplikacyjne (XSS, reguły) od wdrożeniowych (backup, tagi,
  Trivy), więc poprawki nie mieszają się w jednym PR.

### Negatywne / koszty

- Część poprawek wymaga migracji reguł PocketBase i testów cross-tenant.
- Unieważnianie sesji wymaga nowego endpointu/rotacji `tokenKey` i zmiany
  klienta; to większa praca niż „logout”.
- Szyfrowanie backupów i offsite wymaga infrastruktury poza repo.
- Zamknięcie S-01..S-07 opóźni produkcję; to świadoma decyzja.

### Neutralne

- Część znalezisk to znane, świadomie odroczone ryzyka z ADR-0030 (sesja 30
  dni, limiter w pamięci, PESEL/zdrowie bez szyfrowania pola); audyt je
  potwierdza, ale nie zmienia automatycznie decyzji.
- APK bez CSP/HTTPS jest już objęty A-08; S-03 zależy od A-08, ale walidacja
  URL po stronie serwera jest niezależna.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Wypuścić produkcję i naprawiać luki po wdrożeniu | S-01 to przejęcie dowolnego konta; nie ma bezpiecznego okna „na chwilę”. |
| Zostawić testowy OTP za `APP_ENV` i pilnować wdrożenia ręcznie | Jeden skopiowany `.env.example` wystarcza do katastrofy; potrzebna druga flaga i test negatywny. |
| Rozwiązać XSS tylko przez CSP w webie | APK nie ma CSP; walidacja serwerowa i tak jest wymagana. |
| Zablokować wiele sesji zamiast unieważniania | Nie rozwiązuje kradzieży tokenu; organizatorzy potrzebują telefonu i laptopa. |
| Zignorować backup/offsite jako „ops” | To dane osobowe i RODO; brak szyfrowania/offsite to naruszenie, nie drobiazg. |
| Poczekać na zewnętrzny pentest | Nie blokuje naprawy oczywistych luk; pentest może potwierdzić po naprawach. |

## Powiązane

- [ADR-0030](0030-hardening-bezpieczenstwa-api.md) — hardening API i znane ryzyka.
- [ADR-0033](0033-android-audit.md) — audyt Android/Cordova (A-01..A-16).
- [ADR-0034](0034-wielourzadzeniowa-edycja-admina.md) — sesje i współbieżność.
- Issues: [`docs/backlog/issues/2026-11-06-security-audit/`](../backlog/issues/2026-11-06-security-audit/README.md).
