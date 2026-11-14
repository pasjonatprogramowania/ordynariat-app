# ADR-0047: Konta demo w produkcji i w wydaniu publicznym

- **Status:** Zatwierdzony
- **Data:** 2026-11-11
- **Decydenci:** właściciel produktu
- **Dotyczy:** `apps/api/hooks/demoLogin.pb.js`, `apps/api/hooks/lib/demo-login-env.js`, `apps/api/hooks/lib/otp-test-endpoint.js`, `scripts/build-mobile.mjs`, `scripts/check-mobile-artifact.mjs`, `.github/workflows/release.yml`, `apps/web/vite.config.ts`, `AGENTS.md` § 5
- **Zastępuje w części:** [ADR-0030](0030-hardening-bezpieczenstwa-api.md) (pkt 10 - bramka logowania demo), [ADR-0033](0033-android-audit.md) (A-06 - `VITE_DEMO_ACCOUNTS` nieprzekazywane przez build mobilny)

## Kontekst

Konta demo (konto demo pielgrzyma i konto demo organizatora, kod `12345`; adresy
w `apps/api/hooks/lib/demo-accounts.js`) powstały do pokazywania aplikacji bez
realnych danych osobowych. ADR-0030 pkt 10 ustaliło, że logowanie
demo wymaga allowlisty `APP_ENV` (tylko `development`/`local`/`test`) oraz jawnej
flagi `DEMO_LOGIN_ENABLED=true`, a na produkcji konta demo są degradowane.

To ustawowanie kolidowało z trzema faktami:

1. **Weryfikacja wdrożenia.** Po deployu produkcyjnym nie dało się sprawdzić,
   czy panel i aplikacja pielgrzyma działają, bez realnego konta i bez realnego
   e-maila. Konto demo było jedynym bezpiecznym sposobem.
2. **Logowanie OTP na produkcji.** Testowy endpoint `last-otp` zwraca kod OTP dla
   dowolnego adresu. Dołączenie do niego logowania demo pozwalałoby na logowanie
   demo w produkcji, ale w zamian otwierałby odczyt kodów OTP wszystkich
   pielgrzymów. Te dwie rzeczy trzeba rozdzielić.
3. **APK Cordova.** Audyt Androida (ADR-0033, A-06) zapisał, że build mobilny nie
   przekazuje `VITE_DEMO_ACCOUNTS`, więc konta demo działają w APK tylko
   przypadkiem - zależnie od tego, jak skonfigurowano lokalny build.

Właściciel produktu (2026-11-11) zdecydował, że konta demo **zostają** — nie są
usuwane z produkcji ani z żadnego kanału wydania: web, panel organizatora
i APK z Cordovy.

## Decyzja

**Przyjmujemy, że konta demo pozostają włączone w produkcji i we wszystkich
kanałach wydania (aplikacja pielgrzyma, panel organizatora, APK z Cordovy).
Nie usuwamy ich i nie blokujemy ich w produkcji.**

0. **Zakres decyzji.** Konta demo (konto demo pielgrzyma i konto demo
   organizatora, kod `12345`) działają:
   - w aplikacji pielgrzyma (web i APK Cordova),
   - w panelu organizatora (web),
   - na produkcji, na stagingu i lokalnie,
   - we wszystkich obrazach i w APK publikowanych z repozytorium.
   Jedyna różnica między środowiskami to **źródło kodu**: lokalnie kod jest
   w skrzynce testowej, na produkcji podaje go operator.
1. **Logowanie demo ma własną bramkę.** `DEMO_LOGIN_ENABLED=true` włącza route
   `/api/ordynariat/demo-login` niezależnie od `APP_ENV`. Flaga domyślnie
   `false`; włączenie na serwerze to jawna decyzja operatora, nie domyślne
   zachowanie obrazu. Bramka jest w `apps/api/hooks/lib/demo-login-env.js`
   (czysty CommonJS, testowany poza PocketBase).
2. **Testowe endpointy OTP zostają wyłączone na produkcji.**
   `/api/ordynariat/test/last-otp` i `/last-deletion-code` wymagają nadal
   allowlisty `APP_ENV` **oraz** `OTP_TEST_ENDPOINT_ENABLED=true`
   (`apps/api/hooks/lib/otp-test-endpoint.js`). Zwracają kod OTP dla dowolnego
   adresu, więc nigdy nie działają na publicznej instancji. Logowanie demo nie
   potrzebuje odczytywać kodów, więc rozwiązanie nie wymaga ich włączenia.
3. **Konta demo są w obrazach publicznych i w APK.** `release.yml` buduje web i
   admin z `VITE_DEMO_ACCOUNTS=true`, a APK z tym samym argumentem
   (`scripts/build-mobile.mjs` przestał odrzucać flagę w profilu release).
   Build wypisuje ostrzeżenie, że dostęp administracyjny jest publiczny.
4. **Wyłączenie (jeśli ktoś zdecyduje) nadal jest jednym ruchem.**
   `DEMO_LOGIN_ENABLED=false` na serwerze wyłącza logowanie demo; przebudowa
   obrazów i APK bez flagi demo usuwa podpowiedź w UI. Konta demo nie znikają
   z bazy - dostęp jest po stronie bramki, nie danych. **To wyłącznik awaryjny,
   nie planowane zachowanie** - domyślnym stanem jest włączenie.
5. **Decyzja jest jawna w repozytorium.** `AGENTS.md` § 5,
   `docs/architecture/operacje.md` § 2.6, `src-cordova/README.md` i
   `docs/adr/0030` / `docs/adr/0033` (wszczególowienia w nagłówkach) opisują
   stan, żeby kolejny agent nie potraktował tego jako regresji i nie „naprawił".

### Co dokładnie zastępujemy

| Poprzedni zapis | Nowy zapis (ten ADR) |
| --- | --- |
| ADR-0030 pkt 10: „endpoint demo wymaga jednocześnie allowlisty `APP_ENV` i jawnego `DEMO_LOGIN_ENABLED=true`; **w produkcji konta demo są degradowane przy starcie**" | Konta demo **pozostają włączone** w produkcji; bramka to sam `DEMO_LOGIN_ENABLED` (niezależny od `APP_ENV`). Testowe endpointy OTP zostają wyłączone. |
| ADR-0033 A-06: „`VITE_DEMO_ACCOUNTS` nie jest przekazywane przez build mobilny" | Build mobilny przekazuje flagę także w profilu release - **konta demo są w APK**. |
| Skrypt mobilny: „Profil release nie może zawierać kont demo" | Profil release przyjmuje flagę; bez niej kont demo nie ma. |

## Konsekwencje

### Pozytywne
- Wdrożenie produkcyjne da się zweryfikować bez realnych danych osobowych.
- Konto demo działa identycznie w przeglądarce i w APK - jedna ścieżka kodu.
- Testy E2E i instrukcja dla organizatora nie wymagają osobnych kont.
- Rozdzielenie bramek pozwoliło zostawić `last-otp` wyłączony, bez utraty
  logowania demo.

### Negatywne / koszty
- Konto demo organizatora daje **pełny dostęp do panelu na publicznej
  instancji**: lista uczestników z PESEL-em, eksport CSV, rejestry zgód i
  dziennik dostępu. Kto zna adres i kod, wchodzi do panelu. Ryzyko przyjęte
  świadomie.
- Ograniczenie ogranicza ryzyko tylko wtedy, gdy ktoś nie zna adresów kont
  demo. Adresy kont demo są w kodzie repozytorium — dla publicznego wdrożenia
  repozytorium oznacza to, że adresy i kod są jawne.
- Każdy build z flagą demo musi to zgłaszać — ostrzeżenie build-time w
  `apps/web/vite.config.ts` i log startowy API nie wystarczą, jeśli ktoś
  uruchomi build poza CI.

### Neutralne
- Konta demo w produkcji to ta sama funkcja co w dev - brak osobnej ścieżki
  kodu, brak dodatkowych testów poza bramką.
- `DEMO_LOGIN_ENABLED` działa w każdym `APP_ENV`, więc staging i produkcja mają
  tę samą konfigurację.

## Rozważone alternatywy

Wszystkie poniższe alternatywy zostały **odrzucone** - przyjęta decyzja to
konta demo **zostają** w produkcji i we wszystkich kanałach wydania.

| Alternatywa (odrzucona) | Dlaczego odrzucona |
| --- | --- |
| Włączyć na produkcji także `OTP_TEST_ENDPOINT_ENABLED` | Otwiera odczyt kodu OTP dla dowolnego adresu - przejęcie dowolnego konta pielgrzyma. Odrzucone. |
| Usunąć konta demo z produkcji | Właściciel produktu potrzebuje możliwości weryfikacji wdrożenia i pokazywania aplikacji bez danych osobowych. **Odrzucone - konta demo zostają.** |
| Ograniczyć demo do whitelisty adresów IP | Wymaga proxy, którego nie ma, i nie rozwiązuje problemu weryfikacji wdrożenia. |
| Ograniczyć konto demo do roli „gość" bez dostępu do panelu | Oddzielny tryb „podgląd" wymaga nowych reguł dostępu i osobnego UI - koszt większy niż problem. |
| Zostawić produkcję bez demo, a weryfikację robić na stagingu | Staging wymaga osobnych sekretów, wolumenów i Basic Auth; nie da się nim zweryfikować produkcyjnego obrazu. |

## Powiązane

- ADR-y: [ADR-0026](0026-przydzial-kont-do-pielgrzymki.md), [ADR-0029](0029-demo-pielgrzym-wszystkie-pielgrzymki.md), [ADR-0030](0030-hardening-bezpieczenstwa-api.md) (pkt 10), [ADR-0033](0033-android-audit.md) (A-06)
- Dokumentacja: [`docs/architecture/operacje.md`](../architecture/operacje.md) § 2.6-2.7, [`docs/architecture/auth-kontrakt.md`](../architecture/auth-kontrakt.md)
- Zasady pracy agentów: [`AGENTS.md`](../../AGENTS.md) § 5
