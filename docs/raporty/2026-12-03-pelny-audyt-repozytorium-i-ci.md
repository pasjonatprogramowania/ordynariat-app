# Pełny audyt repozytorium i potoków CI/CD (`origin/master`)

- **Data audytu:** 2026-12-03
- **Audytowany stan bazowy:** `origin/master` @ `2f36ce2`
- **Zakres:** GitHub Actions, ochrona gałęzi i rulesety, pokrycie testami integracyjnymi i E2E, bezpieczeństwo API/backendu, jakość frontendu (Vue/Quasar/TypeScript/mobile-first/PWA), spójność backlogu GitHub Issues oraz status toru Android/Cordova (`[LEGACY]`).
- **Metodologia:** deterministyczny przegląd kodu i konfiguracji na `origin/master` @ `2f36ce2`, analiza ostatnich uruchomień GitHub Actions (`gh run list` / `gh run view --log-failed`), kontrola API ochrony gałęzi i rulesetów GitHub oraz zestawienie z otwartymi zgłoszeniami backlogu.

---

## 1. Najważniejsze wnioski (TL;DR)

1. **TAK — konfiguracja GitHub Actions i ochrony gałęzi pomija krytyczne sygnały o tym, czy kod działa.**
   - Gałąź `master` **nie ma skonfigurowanych wymaganych status checków ani wymogu recenzji PR** (dwa aktywne rulesety `aa` i `gg` mają puste `conditions.ref_name.include: []`, więc nie obejmują żadnej gałęzi). Dowód: PR #332 (`2f36ce2`) został scalony do `master` mimo **czerwonego** przebiegu `CI` (`46119898781`).
   - **34 z 48 plików testów integracyjnych PocketBase (71%) nie uruchamia się w CI** (`.github/workflows/ci.yml` uruchamia 14 plików: 13 w jobie `integration` dla zakresu D-07 i DR oraz 1 w jobie `api-docs`), w tym testy reguł bezpieczeństwa (`security-api-rules.test.mjs`, `security-hardening.test.mjs`), RODO (`gdpr.test.mjs`), czatu (`chat.test.mjs`, `chat-group-room.test.mjs`), obecności QR (`attendance-proof.test.mjs`) i roli opiekuna (`guardian-role.test.mjs`).
   - `Security` (Gitleaks) jest **czerwony** na `master` (`46442753951`), ale nie blokuje PR; `CodeQL (JS/TS)` ma `if: github.event_name != 'pull_request'` oraz `continue-on-error: true`.
2. **Przyczyna awarii `Android emulator (nightly)` (`47009145216`) i decyzja `[LEGACY]`:**
   - Nocne przebiegi (`47009145216`, `46732665907`, `46418825019`) kończyły się w kroku `Android SDK (platform 36, build-tools 36.0.0)` błędem `sdkmanager: command not found` (kod wyjścia `127`), ponieważ obraz runnera `ubuntu-latest` przeszedł na Ubuntu 26.04 LTS (`20261122.9.1`), gdzie `sdkmanager` nie jest domyślnie na `PATH`.
   - Zgodnie z decyzją właściciela repozytorium cały tor Android/Cordova w CI (`android-emulator.yml`, `android-build` w `ci.yml`, `android-release` w `release.yml`) oraz w [dokumentacji operacyjnej](../architecture/operacje.md) został oznaczony jako **`[LEGACY]`**, wyłączono harmonogram nocny `schedule` w `android-emulator.yml` (pozostawiono `workflow_dispatch`), **bez usuwania żadnego kodu** (`src-cordova/` i `scripts/build-mobile.mjs` pozostały nietknięte).
3. **Realny błąd produkcyjny na `master` wymagający szybkiej poprawki (osobny PR):**
   - `packages/api-client/src/client.ts:245-253` — metoda `deleteParticipantAccount()` nie przekazuje `token: this.token` do `this.send(...)`, podczas gdy `this.send` nie dopina tokenu domyślnie, a endpoint `POST /api/ordynariat/delete-participant` (`apps/api/hooks/adminDelete.pb.js:30`) wymaga autoryzacji `role === 'admin'`. Każde wywołanie z panelu administracyjnego kończy się `403`.
4. **Higiena kodu i backlogu:**
   - Mocne strony: zero `: any` / `as any` w kodzie źródłowym `src/`, zero zagnieżdżonych `<q-page>`, jedyne `v-html` przechodzi przez `sanitizeRichText`, podwójna bramka testowych endpointów OTP/RODO działa poprawnie.
   - Obszary do uporządkowania: 20 przycisków `<q-btn>` z atrybutem `dense` (ryzyko naruszenia progu 44×44 px z `AGENTS.md § 14.1`), 2 bezpośrednie wywołania `fetch(...)` w widokach Vue, 4 zakodowane kolory heksadecymalne w `<style>`, oraz wyraźny rozjazd między otwartymi zgłoszeniami GitHub Issues (`#281`–`#284`) a wdrożoną już migracją `1751002300_security_api_rules.js`.

---

## 2. Audyt GitHub Actions i ślepych plamek CI

### 2.1 Ostatnie przebiegi na gałęzi `master`

| Workflow | ID uruchomienia | Data | Status | Przyczyna / obserwacja |
| --- | --- | --- | --- | --- |
| `CI` | `46119898781` | 2026-11-28 | **FAIL** (12/13 jobów OK) | `E2E Playwright`: timeout 30 s w `tests/e2e/offline.spec.ts:16` (`waitForServiceWorker` → `caches.keys().length > 0`); `registration.spec.ts:80` przeszedł dopiero w `retry #1` (wcześniej HTTP 404). |
| `Android emulator (nightly)` | `47009145216` (też `46732665907`, `46418825019`) | 2026-12-03 | **FAIL** | `sdkmanager: command not found` (kod wyjścia `127`) na runnerze `ubuntu-latest` (Ubuntu 26.04 LTS). Oznaczono jako `[LEGACY]`, wyłączono `schedule`. |
| `Security` | `46442753951` | 2026-11-30 | **FAIL** (6/7 jobów OK) | `Gitleaks` zgłasza 3 historyczne trafienia (`fetch-depth: 0`): `tests/integration/push-worker-account.test.mjs:111-112` (`b73897ee`, testowe pola `password`/`passwordConfirm`) i `tests/integration/gdpr.test.mjs:124` (`fd120807`, testowy błędny kod `'000000'`). |
| `Cleanup images` | `46421683245` | 2026-11-30 | **FAIL** | Błąd 404 API GHCR (`Package not found`) dla `ordynariat-web`, `ordynariat-api`, `ordynariat-admin` — w rejestrze nie opublikowano jeszcze żadnego wydania tagiem. |

### 2.2 Krytyczne ślepe plamki („czy pomijamy ważne informacje?”)

| Priorytet | Problem | Dowód (plik / API) | Skutek dla wiarygodności testów |
| --- | --- | --- | --- |
| **P0** | Brak wymaganych status checków i recenzji na `master` | `branches/master/protection` (brak `required_status_checks` i `required_pull_request_reviews`); rulesety `26797613` (`aa`) i `26797616` (`gg`) mają `conditions.ref_name.include: []` | Czerwone PR-y mogą być scalane do `master` (potwierdzone na PR #332). Test `tests/unit/ci/branch-protection.test.mjs` pilnuje spójności dokumentacji z `ci.yml`, ale nie weryfikuje rzeczywistych ustawień na GitHubie. |
| **P0** | 34 z 48 plików testów integracyjnych PocketBase nie biegnie w CI (71% pominięte) | `.github/workflows/ci.yml:254-286` (13 plików D-07 + DR) oraz `:66` (`api-examples.test.mjs` w `api-docs`) = 14 z 48 plików w `tests/integration/**/*.test.mjs` | Regresje w RODO (`gdpr.test.mjs`), regułach API (`security-api-rules.test.mjs`, `security-hardening.test.mjs`), czacie, obecności QR, plikach prywatnych (`file-access.test.mjs`), iCal, roli opiekuna i współbieżności nie są wykrywane na PR ani na `master`. |
| **P1** | Czerwony test offline E2E + 10 pomijanych scenariuszy w `e2e` | `tests/e2e/offline.spec.ts:16`, `tests/e2e/helpers/offline.ts:25`, `.github/workflows/ci.yml:389-392` | `ci.yml` uruchamia `--project=chromium` (a nie `chromium-offline`), ponadto `chat-v2.spec.ts` i `attendance-chat-admin-ux.spec.ts` pomijają testy bez `demo-login`, a projekt mobilny `pixel-7` w CI uruchamia wyłącznie `mobile.spec.ts` i `smoke.spec.ts`. |
| **P1** | `Security` nie blokuje PR, a `CodeQL` ma `continue-on-error: true` | `.github/workflows/security.yml:179-180` (`if: github.event_name != 'pull_request'` + `continue-on-error: true`) | Wykryte alerty Gitleaks oraz błędy lub wyniki CodeQL nie zatrzymują scalania kodu. |
| **P2** | `scripts/check-rodo.mjs` wyłączony w CI | `.github/workflows/ci.yml:134` | Decyzja udokumentowana w [ADR-0045](../adr/0045-wylaczenie-bramki-rodo-w-ci.md) — świadomy wyjątek, ale wymaga okresowego przeglądu ręcznego. |
| **P2** | Ostrzeżenia deprecacji Node 20 w akcjach GitHub | Logi `CI` / `Security` / `Cleanup images` | Akcje `actions/checkout`, `actions/setup-node`, `actions/setup-java`, `actions/upload-artifact` i `actions/delete-package-versions` wymagają aktualizacji przypiętych SHA do wersji wspierających Node 24 przed terminem wygaszenia przez GitHub. |

### 2.3 Lista 34 plików testów integracyjnych nieuruchamianych obecnie w CI

`access-log.test.mjs`, `admin-panel.test.mjs`, `attendance-proof.test.mjs`, `chat-group-room.test.mjs`, `chat.test.mjs`, `consent.test.mjs`, `contacts-documents.test.mjs`, `content-collections.test.mjs`, `demo-all-pilgrimages.test.mjs`, `demo-login.test.mjs`, `domain-collections.test.mjs`, `email-templates.test.mjs`, `export.test.mjs`, `file-access.test.mjs`, `gdpr.test.mjs`, `guardian-groups-read.test.mjs`, `guardian-role.test.mjs`, `ical-event.test.mjs`, `ical-feed.test.mjs`, `idempotency.test.mjs`, `logs-no-otp.test.mjs`, `optimistic-concurrency.test.mjs`, `otp-contract.test.mjs`, `participants-validation.test.mjs`, `pilgrimage-scope.test.mjs`, `public-pilgrimages.test.mjs`, `push-outbox.test.mjs`, `rate-limit-ip.test.mjs`, `retention.test.mjs`, `security-api-rules.test.mjs`, `security-hardening.test.mjs`, `seed-idempotency.test.mjs`, `userdata-collections.test.mjs`, `users-config.test.mjs`.

---

## 3. Audyt bezpieczeństwa i backendu

### 3.1 Zweryfikowane problemy w kodzie na `origin/master`

| Priorytet | Obszar | Lokalizacja | Opis i wpływ |
| --- | --- | --- | --- |
| **P0 / WYSOKIE** | Brak nagłówka autoryzacji w `deleteParticipantAccount` | `packages/api-client/src/client.ts:245-253` oraz `apps/api/hooks/adminDelete.pb.js:30` | `this.send` (`client.ts:72-97`) nie dołącza `this.token` automatycznie; w odróżnieniu od `logClientEvent` (`:223`) i `updateProfile` (`:242`), metoda `deleteParticipantAccount` pomija `token: this.token`. Endpoint twardego usunięcia uczestnika RODO odrzuca żądanie kodem `403`. |
| **P1 / ŚREDNIE** | Brak allowlisty hostów push w `push-worker` (SSRF) | `apps/push-worker/src/index.mjs:175,285` | Worker przekazuje pole `sub.endpoint` bezpośrednio do `webPush.sendNotification` bez weryfikacji schematu HTTPS i blokady adresów prywatnych/wewnętrznych (powiązane z `#290`). |
| **P2 / NISKIE** | Brak flagi `hidden` na `pilgrimages.ical_token` | `apps/api/migrations/1751000100_domain.js:59` | Token iCal jest zwykłym polem `text` bez ukrycia w serializacji rekordu `pilgrimages`; wymaga weryfikacji, czy publiczny odczyt kolekcji `pilgrimages` nie ujawnia go klientom nieuprawnionym (endpoint publiczny `publicPilgrimages.pb.js` filtruje pola osobno). |

### 3.2 Elementy potwierdzone jako zabezpieczone

- **Podwójna bramka endpointów testowych OTP / RODO (`#252`):** `apps/api/hooks/gdpr.pb.js:420-431` (`/api/ordynariat/test/last-deletion-code`), `apps/api/hooks/onRecordRequestOTPRequest.pb.js:327-336` oraz `apps/api/hooks/demoLogin.pb.js:7-35` stosują fail-closed `isOtpTestEndpointEnabled(APP_ENV, OTP_TEST_ENDPOINT_ENABLED)`.
- **Reguły API i walidacja (`S-02..S-06`):** migracje `apps/api/migrations/1751002200_security_hardening.js` oraz `apps/api/migrations/1751002300_security_api_rules.js` egzekwują `users.createRule = null`, wyłączenie self-delete, walidację wzorcem `file_url` i `map_points.icon`, wymóg `is_published = true` w `pilgrimage_documents` oraz izolację pielgrzymkową `data_requests`, `security_events` i `retention_reports`.
- **Czyszczenie Cache Storage po wylogowaniu z panelu (`#251`):** poprawka zaimplementowana i przetestowana w otwartym PR #335 (`fix/admin-logout-clear-api-cache`), oczekuje na scalenie.

---

## 4. Audyt frontendu, Mobile-First, PWA i TypeScript

### 4.1 Elementy zgodne ze standardami (`AGENTS.md § 8` i `§ 14`)

- **TypeScript strict:** `0` wystąpień `: any` lub `as any` w kodzie produkcyjnym (`apps/*/src`, `packages/*/src`).
- **XSS / `v-html`:** jedyne użycie `v-html` w całym repozytorium znajduje się w `packages/ui/src/components/RichText.vue:16` i renderuje wyłącznie wynik `sanitizeRichText`.
- **Układ Quasar (`QPage`):** `0` zagnieżdżonych `<q-page>` w widokach `apps/web/src/views` i `apps/admin/src/views`.

### 4.2 Znalezione odchylenia do poprawy

| Priorytet | Zasada | Lokalizacja | Opis |
| --- | --- | --- | --- |
| **P1 / ŚREDNIE** | Cele dotykowe min. 44×44 px (`AGENTS.md § 14.1`) | 20 wystąpień `dense` na `<q-btn>`: `apps/web/src/views/PlanView.vue:60,86` oraz `apps/admin/src/` (`IconPicker.vue:83`, `AccessLogView.vue:221,228`, `ConsentsView.vue:241`, `DocumentsView.vue:321`, `GroupsView.vue:410`, `MapPointsView.vue:691`, `NewsView.vue:375,642`, `ParticipantDetailView.vue:150` i in.) | Atrybut `dense` zmniejsza wysokość przycisku poniżej 44 px, co narusza zasadę mobile-first dla użytkowników 30–70 lat (powiązane z `#273`). |
| **P2 / NISKIE** | Warstwa sieciowa w `packages/api-client` (`AGENTS.md § 6`) | `apps/web/src/views/DocumentsView.vue:198`, `apps/web/src/views/NewsView.vue:92` | Bezpośrednie wywołania `fetch(url, { signal })` w komponentach Vue (pobieranie plików binarnych/PDF z timeoutem 3 s) — warto wydzielić pomocnik do `packages/api-client` lub jawnie udokumentować wyjątek. |
| **P2 / NISKIE** | Zakaz zakodowanych heksów (`AGENTS.md § 8.3`) | `apps/web/src/views/MapView.vue`, `apps/web/src/views/NewsView.vue`, `apps/admin/src/components/ResponsiveTableCard.vue`, `apps/admin/src/components/groups/GroupColorPicker.vue` | 4 pliki z zakodowanymi kolorami heksadecymalnymi zamiast zmiennych tokenów z `packages/ui/src/styles/quasar-surfaces.css` (poza paletą wyboru koloru grupy warto przenieść na tokeny). |

---

## 5. Rozjazd backlogu GitHub Issues względem `origin/master`

Stan na 2026-12-03: **84 otwarte zgłoszenia** (`26` technicznych/produktowych + `58` z etykietą `testy-manualne`).

| Grupa zgłoszeń | Stan w kodzie `origin/master` | Rekomendacja |
| --- | --- | --- |
| `#251` (cache API admina) | Poprawione w otwartym PR #335 | Scalić PR #335 po zielonym CI (`Closes #251`). |
| `#281` (`S-03`), `#282` (`S-04`), `#283` (`S-05`), `#284` (`S-06`) | Zaimplementowane w `1751002300_security_api_rules.js` i pokryte `tests/integration/security-api-rules.test.mjs` | Włączyć `security-api-rules.test.mjs` w `ci.yml`, zweryfikować kryteria akceptacji i zamknąć zrealizowane zgłoszenia (decyzja człowieka). |
| `#264` (`A-01`), `#265` (`A-02`), `#272` (`A-09`), część `#302` (`PR-14`) | Dotyczą toru Android/Cordova oznaczonego jako `[LEGACY]` | Oznaczyć etykietą/komentarzem `[LEGACY]` lub zamrozić do czasu decyzji o przyszłości aplikacji natywnej. |
| `#273` (`A-10`), `#290` (`S-12`), `#295`–`#301` (`PR-06..PR-13`), `#311`, `#320` | Aktywne zagadnienia web/admin/backend/infra | Priorytetyzować zgodnie z planem w § 6 (najpierw braki w CI, `deleteParticipantAccount`, stabilność `offline.spec.ts` i cele dotykowe 44 px). |

---

## 6. Rekomendowany plan działań (P0 / P1 / P2)

### P0 — Natychmiast (odblokowanie wiarygodności CI i realny bug na `master`)

1. **Włączyć ochronę gałęzi `master` w panelu GitHub** (wykonuje człowiek zgodnie z `AGENTS.md § 3` i [operacje.md § 14](../architecture/operacje.md)):
   - Włączyć *Require a pull request before merging* oraz *Require status checks to pass* dla wszystkich jobów z `ci.yml` (`docs`, `api-docs`, `lint`, `typecheck`, `test`, `quality`, `build`, `android-build`, `docker`, `integration`, `e2e`, `lighthouse`, `commits` — uwaga: panel GitHub wybiera je po wyświetlanym polu `name:` joba) oraz rozważyć dodanie `Gitleaks` z `security.yml`.
   - Naprawić albo usunąć puste rulesety `aa` (`26797613`) i `gg` (`26797616`), które mają puste `conditions.ref_name.include: []`.
2. **Naprawić `deleteParticipantAccount()` w `packages/api-client/src/client.ts:245-253`** (dodać `token: this.token` + test jednostkowy weryfikujący przesyłanie nagłówka `Authorization`).
3. **Rozszerzyć job `integration` w `.github/workflows/ci.yml`** o pozostałe 34 pliki z `tests/integration/` (izolacja portów efemerycznych zamiast stałego portu `8098`, albo uruchomienie macierzą/grupami po jednym procesie).

### P1 — Krótkoterminowo (stabilizacja bramek i bezpieczeństwo)

1. **Naprawić `tests/e2e/offline.spec.ts:16` i niestabilność `registration.spec.ts:80`** — użyć projektu `chromium-offline` (z jawnym `serviceWorkers: 'allow'`) i wyeliminować race condition w rejestracji.
2. **Wyczyścić 3 fałszywe alarmy Gitleaks** w `.gitleaks.toml` (allowlista dla testów integracyjnych po weryfikacji, że to wyłącznie fikcyjne dane testowe) oraz usunąć `continue-on-error: true` z `CodeQL` po sprawdzeniu, czy przechodzi czysto.
3. **Dodać walidację SSRF dla `push_subscriptions.endpoint`** (`apps/push-worker/src/index.mjs` oraz hook PocketBase — `#290`).
4. **Usunąć `dense` z przycisków dotykowych `<q-btn>`** w `PlanView.vue` oraz widokach `apps/admin` (`#273`).

### P2 — Higiena i utrzymanie

1. Zaktualizować przypięte SHA akcji GitHub (`checkout`, `setup-node`, `setup-java`, `upload-artifact`, `delete-package-versions`) na wersje wspierające Node 24.
2. Zabezpieczyć workflow `cleanup-images.yml` przed błędem 404, gdy pakiety GHCR nie mają jeszcze żadnej opublikowanej wersji.
3. Przejrzeć otwarte zgłoszenia `#281`–`#284` oraz zgłoszenia Android (`#264`, `#265`, `#272`) i zsynchronizować ich status z `master`.
