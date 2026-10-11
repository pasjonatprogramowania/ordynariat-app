# E6 — Jakość i testy

- **Cel epiku:** zbudować piramidę testów z ADR-0006 (Vitest, integracja z PocketBase, MSW, Playwright) i uczynić z niej bramkę, która nie przepuszcza regresji w regułach dostępu, migracjach i przepływie OTP.
- **Wartość dla użytkownika:** pielgrzym nie widzi cudzych danych, logowanie działa przy pierwszej próbie, a organizator nie dowiaduje się o błędzie dopiero na trasie.
- **Zależne epiki:** wymaga E2, E3, E4 oraz E7 (Docker i CI). Ten epik jest wymagany przez E7 (D-05, D-06, D-07) i E8 (R-11 korzysta z testów wielodostępnych).
- **Definicja ukończenia epiku (DoD):**
  - [ ] `npm run test` uruchamia cztery projekty Vitest (web, admin, shared, api-client) i przechodzi lokalnie oraz w CI.
  - [ ] Testy reguł dostępu zawierają przypadki negatywne dla każdej kolekcji z danymi osobowymi i failują po wyłączeniu reguł (dowód: próba na kopii z wyłączoną regułą).
  - [ ] Test OTP dowodzi trzech rzeczy: kod ważny 15 minut, ponowne żądanie nie unieważnia poprzedniego kodu, kod przeżywa restart procesu.
  - [ ] Testy migracji startują z pustej bazy i porównują schemat ze snapshotem.
  - [ ] Pokrycie `packages/shared` i `apps/api/hooks` ≥ 70% linii, egzekwowane w CI.

## Podsumowanie zadań

| ID | Zadanie | Zależy od | Rozmiar | Pliki (główne) |
| --- | --- | --- | --- | --- |
| T-01 | Konfiguracja Vitest: unit + component, jsdom, Vuetify, polyfill | F-01 | M | `vitest.workspace.ts`, `tests/setup/vitest.setup.ts` |
| T-02 | Harness integracyjny z PocketBase w Dockerze | T-01, D-01 | L | `tests/integration/helpers/pb-harness.ts` |
| T-03 | Fabryki danych testowych | T-01, F-03 | M | `tests/factories/**` |
| T-04 | Strategia danych testowych i seed fixtures | T-02, T-03 | M | `tests/fixtures/seed.fixture.json`, `apps/api/seed/seed.mjs` |
| T-05 | MSW dla kontraktów API | T-01, T-03, F-04 | M | `tests/mocks/handlers.ts` |
| T-06 | Testy reguł dostępu (pozytywne i negatywne) | T-02, T-04 | L | `tests/integration/access-rules/**` |
| T-07 | Testy migracji na czystej bazie | T-02 | M | `tests/integration/migrations/**` |
| T-08 | Test przepływu OTP bez prawdziwego SMTP | T-02, T-04 | L | `tests/integration/auth/otp.spec.ts` |
| T-09 | Test kontraktu api-client ↔ API | T-02, T-05 | M | `tests/integration/contract/**` |
| T-10 | Playwright E2E: konfiguracja i scenariusze krytyczne | F-02, F-07, F-10, E3-04, D-01 | L | `playwright.config.ts`, `tests/e2e/**` |
| T-11 | E2E offline | T-10, P-04 | M | `tests/e2e/offline.spec.ts` |
| T-12 | axe-core: testy dostępności w E2E | T-10, F-21 | M | `tests/e2e/a11y.spec.ts` |
| T-13 | Test brakujących kluczy i18n i pluralizacji | T-01, F-22 | S | `tests/unit/i18n/**` |
| T-14 | Test wykrywający dane osobowe i sekrety w seedach | T-04 | S | `tests/unit/security/no-pii-in-seeds.spec.ts` |
| T-15 | Pokrycie kodu z progiem 70% | T-01, D-05 | M | `vitest.workspace.ts`, `.github/workflows/ci.yml` |
| T-16 | Testy wydajnościowe i budżety w CI | T-10, P-08 | M | `tests/e2e/performance.spec.ts` |

---

## T-01 — Konfiguracja Vitest: unit + component, jsdom, Vuetify, polyfill

**Cel:** jeden runner Vitest obsługuje cztery projekty (`apps/web`, `apps/admin`, `packages/shared`, `packages/api-client`) z poprawnym środowiskiem dla komponentów Vuetify i wspólnym setupem.

**Kontekst:** prototyp nie ma runnera testów — `package.json:9` w `legacy/pielgrzym-vue` uruchamia dwa skrypty Node (`check-chords.mjs`, `check-mock.mjs`), brak Vitest mimo deklaracji w `README.md:41` (`docs/recon/01-frontend-audit.md`, dług techniczny poz. 2). Oficjalna dokumentacja Vuetify (zweryfikowana w `docs/recon/03-ui-framework-eval.md`, źródło M14) wymaga dwóch rzeczy, o których łatwo zapomnieć: `resize-observer-polyfill` oraz `server.deps.inline: ['vuetify']` — bez nich testy komponentów wywalają się na importach ESM.

**Zależy od:** F-01

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `vitest.workspace.ts` | cztery projekty z własnymi ustawieniami środowiska |
| utwórz | `tests/setup/vitest.setup.ts` | polyfille, atrapa `matchMedia`, wyciszenie ostrzeżeń Vuetify |
| utwórz | `apps/web/vitest.config.ts`, `apps/admin/vitest.config.ts` | `environment: 'jsdom'`, `setupFiles`, `server.deps.inline: ['vuetify']` |
| utwórz | `packages/shared/vitest.config.ts`, `packages/api-client/vitest.config.ts` | `environment: 'node'` (bez DOM) |
| zmień | `package.json` (root) | skrypty `test`, `test:watch`, `test:coverage`, `test:integration` |

**Jak to zrobić (kroki):**
1. W `vitest.workspace.ts` zdefiniuj cztery projekty z nazwami `web`, `admin`, `shared`, `api-client`; każdy wskazuje własny plik konfiguracyjny.
2. Projekty `web` i `admin`: `environment: 'jsdom'`, `server.deps.inline: ['vuetify']`, `setupFiles: ['tests/setup/vitest.setup.ts']`, `globals: false` (jawne importy z `vitest`).
3. Setup: `resize-observer-polyfill`, atrapa `window.matchMedia` (używana przez Vuetify i F-20), atrapa `IntersectionObserver` i `visualViewport`; `localStorage` i `indexedDB` w jsdom są dostępne, ale czyść je w `beforeEach` (wspólna funkcja `resetBrowserState()`).
4. Projekty `shared` i `api-client`: `environment: 'node'`, bez Vuetify; testy `api-client` używają MSW w trybie node (T-05).
5. Rozdziel testy integracyjne: pliki `*.integration.spec.ts` uruchamiane osobną konfiguracją `vitest.integration.config.ts` (T-02) — domyślny `npm run test` NIE wymaga Dockera (ADR-0006, „Neutralne”).
6. Wyklucz z uruchamiania katalog `legacy/` (osobny projekt z własnym `node_modules`, ADR-0001) i `node_modules`.
7. Ustaw `testTimeout: 10000` dla testów jednostkowych i `hookTimeout: 60000` dla integracyjnych.

**Kontrakt / interfejsy:**
- `resetBrowserState(): void` — czyści `localStorage`, `sessionStorage`, `indexedDB` i mocki; eksportowana z `tests/setup/vitest.setup.ts`.
- Nazwy skryptów: `test`, `test:watch`, `test:coverage` (unit + component), `test:integration` (wymaga Dockera).
- Konwencja plików: `*.spec.ts` obok kodu albo w `__tests__/`; testy integracyjne z sufiksem `.integration.spec.ts`; E2E w `tests/e2e/` (ADR-0006 pkt 9).

**Testy (obowiązkowe):**
- `tests/setup/__tests__/setup.spec.ts`: `resetBrowserState()` czyści `localStorage` i `indexedDB`; `window.matchMedia` zwraca obiekt z `addEventListener`.
- Test dymny każdego projektu: `apps/web/src/app/__tests__/smoke.spec.ts` montuje `v-app` przez `@vue/test-utils` (dowód, że `server.deps.inline` działa); `packages/shared/src/__tests__/smoke.spec.ts` uruchamia czystą funkcję.
- Test negatywny: `vitest.workspace.ts` nie zawiera wzorca obejmującego `legacy/` (asercja na konfigurację).
- Komenda: `npm run test`, `npm run test -- --project web`, `npm run test:coverage`.

**Kryteria akceptacji:**
- [ ] `npm run test` przechodzi bez Dockera i bez sieci w czasie < 30 s.
- [ ] Test montujący komponent Vuetify przechodzi bez błędów importu ESM.
- [ ] `npm run test:coverage` generuje raport pokrycia dla czterech projektów.
- [ ] Testy w `legacy/` nie są uruchamiane.

**Dowód wykonania (wymagany w PR):**
- `npm run test` → wklejony wynik z liczbą projektów i testów.
- Wklejony fragment `vitest.workspace.ts` i `vitest.setup.ts`.
- Wklejony wynik `npm run test -- --project web` (dowód działania `server.deps.inline`).

**ADR:** ADR-0006 pkt 1, 9 i 10 (jeden runner, konwencja nazw, zakaz testów, które nie mogą failować).
**Ryzyka / uwagi:** `server.deps.inline` jest wymagane dla Vuetify — bez tego testy komponentów padają na importach; nie zastępuj tego mockami Vuetify. Nie dodawaj `globals: true`, bo jawne importy są czytelniejsze i lepiej działają z TypeScriptem.

---

## T-02 — Harness integracyjny z PocketBase w Dockerze

**Cel:** testy integracyjne same podnoszą PocketBase w kontenerze na osobnych danych, czekają na gotowość, udostępniają klienta z sesją administratora i czyszczą bazę między plikami testowymi.

**Kontekst:** ADR-0006 poziom 2 wymaga testów przeciwko prawdziwemu PocketBase w kontenerze (reguły dostępu, migracje, OTP, unikalność). Bez wspólnego harnessu każde zadanie wymyśli własny sposób startu kontenera, co kończy się testami zależnymi od kolejności i „zielonymi u siebie”. ADR-0009 pkt 1 zakłada ten sam mechanizm w CI (`services:` w jobie integracyjnym — D-06).

**Zależy od:** T-01, D-01

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `tests/integration/globalSetup.ts` | start kontenera, oczekiwanie na gotowość, migracje, teardown |
| utwórz | `tests/integration/helpers/pb-harness.ts` | `pbTestClient()`, `asAdmin()`, `asUser()`, `resetDatabase()` |
| utwórz | `infra/docker/docker-compose.test.yml` | usługa PocketBase na wolumenie `pb_data_test` i porcie `8091` |
| utwórz | `vitest.integration.config.ts` | osobna konfiguracja z `globalSetup` i dłuższymi timeoutami |
| zmień | `package.json` (root) | skrypt `test:integration` |

**Jak to zrobić (kroki):**
1. `docker-compose.test.yml`: usługa `api` z `PB_VERSION`, port `8091:8090`, wolumen `pb_data_test` (nazwany, oddzielony od danych deweloperskich), `TZ=UTC`, `healthcheck` na `/api/health`.
2. `globalSetup.ts`: sprawdź dostępność Dockera (`docker info`), uruchom `docker compose -f infra/docker/docker-compose.test.yml up -d --wait`, poczekaj na `/api/health` (maks. 60 s), uruchom migracje (`migrate up`), utwórz konto administratora testowego z `PB_ADMIN_EMAIL`/`PB_ADMIN_PASSWORD` (wartości fikcyjne dla środowiska testowego, NIE z produkcji).
3. W `teardown` zatrzymaj kontener i usuń wolumen tylko, gdy `KEEP_PB_TEST=1` nie jest ustawione (możliwość debugowania po nieudanym teście).
4. `pbTestClient()` zwraca klienta PocketBase wskazującego na `PB_TEST_URL` (domyślnie `http://127.0.0.1:8091`); `asAdmin()` loguje konto administratora, `asUser(email)` loguje użytkownika przez OTP z atrapą mailera (T-08).
5. `resetDatabase()` czyści kolekcje danych (nie schematu) przed każdym plikiem testowym, w kolejności od najbardziej zależnych (`participants`, `consents`, `access_logs` …), z pominięciem konta administratora.
6. W CI (D-06) kontener jest dostarczany przez `services:` — harness wykrywa `CI=true` i nie uruchamia Dockera, tylko łączy się z istniejącym adresem. Brak podwójnego startu.
7. Jeśli PocketBase nie odpowie w 60 s, harness kończy się czytelnym błędem z ostatnimi 50 liniami logów kontenera (nie „timeout” bez kontekstu).

**Kontrakt / interfejsy:**
- `pbTestClient(): PocketBase`, `asAdmin(): Promise<PocketBase>`, `asUser(email: string): Promise<PocketBase>`, `resetDatabase(): Promise<void>`, `stopHarness(): Promise<void>`.
- Adres testowy wyłącznie z `PB_TEST_URL` (domyślnie `http://127.0.0.1:8091`); port `8091` nie koliduje z deweloperskim `8090` (AGENTS.md §11).
- Wolumen `pb_data_test` jest oddzielony od `pb_data` — testy nigdy nie dotykają danych deweloperskich.

**Testy (obowiązkowe):**
- `tests/integration/__tests__/harness.integration.spec.ts`: (a) `resetDatabase()` usuwa utworzony rekord i nie usuwa konta administratora; (b) `asUser('test@example.com')` kończy się sesją z rolą `user`; (c) drugie wywołanie `globalSetup` w tym samym przebiegu nie startuje drugiego kontenera.
- Test negatywny: przy zatrzymanym Dockerze harness kończy się w ≤ 60 s z komunikatem zawierającym słowo `docker` i ostatnie linie logów.
- Komenda: `npm run test:integration -- __tests__/harness`.

**Kryteria akceptacji:**
- [ ] `npm run test:integration` sam podnosi i zatrzymuje kontener; nie wymaga ręcznego `docker compose up`.
- [ ] Testy nie dotykają wolumenu `pb_data` (dane deweloperskie nietknięte).
- [ ] W CI harness łączy się z usługą zamiast startować drugi kontener.
- [ ] Po nieudanym teście z `KEEP_PB_TEST=1` kontener i dane zostają do debugowania.

**Dowód wykonania (wymagany w PR):**
- `npm run test:integration -- __tests__/harness` → wklejony wynik.
- Wklejony `docker compose -f infra/docker/docker-compose.test.yml ps` w trakcie przebiegu.
- Wklejony wynik `docker volume ls` po teardownie (brak wolumenu przy domyślnych ustawieniach).

**ADR:** ADR-0006 poziom 2 (integracyjne z PocketBase w kontenerze), ADR-0009 pkt 1 (`services:` w CI), ADR-0002 (obrazy z przypiętą wersją).
**Ryzyka / uwagi:** Testy integracyjne nie mogą zależeć od kolejności — każdy plik zaczyna od `resetDatabase()`. Nie używaj portu `8090`, żeby nie kolidować z lokalnym środowiskiem deweloperskim.

---

## T-03 — Fabryki danych testowych

**Cel:** powstaje jedno miejsce tworzenia danych testowych (pielgrzymki, uczestnicy, treści, wydarzenia) z możliwością nadpisania pól i z deterministycznym ziarnem losowości.

**Kontekst:** ADR-0006 pkt 9 wskazuje `tests/factories/` jako miejsce fabryk, a konsekwencje negatywne wprost mówią o koszcie ich utrzymania — dlatego fabryki mają być jedne dla całego repo, a nie po jednej w każdym pliku testowym. Dane muszą być fikcyjne: domena `example.com` i nazwiska oczywiście przykładowe (AGENTS.md §5, ADR-0010 pkt 1).

**Zależy od:** T-01, F-03

**Pliki do zmiany:**
| Akcja | Strona | Co się zmienia |
| --- | --- | --- |
| utwórz | `tests/factories/index.ts` | eksport wszystkich fabryk i `seed(ziarno)` |
| utwórz | `tests/factories/pilgrimage.ts` | `makePilgrimage(overrides?)` |
| utwórz | `tests/factories/participant.ts` | `makeParticipant(overrides?)` |
| utwórz | `tests/factories/content.ts` | `makeSong`, `makePrayer`, `makeDay`, `makeEvent`, `makeMapPoint` |
| utwórz | `tests/factories/user.ts` | `makeUser({ role })` |

**Jak to zrobić (kroki):**
1. Zbuduj prosty generator: `createFactory<T>(defaults: (seq: number) => T)` zwracający funkcję `(overrides?: Partial<T>) => T`; każde wywołanie zwiększa licznik, więc e-maile i slugi są unikalne bez ręcznego numerowania.
2. `makeParticipant`: domyślnie tworzy `Jan Przykladowy`, `jan.przykladowy<N>@example.com`, telefon `+48500000000 + N`, `status: 'pending'`; pola `healthNotes` i `pesel` są `null` domyślnie (minimalizacja — ADR-0010 pkt 2).
3. `makePilgrimage`: `name: 'Pielgrzymka Testowa <N>'`, `slug` generowany przez `slugify` (F-03), zakres dat w przyszłości liczony od stałej daty bazowej (`2027-08-15`), `status: 'planned'`.
4. `makeSong`: dwie linie z akordami wyłącznie ze słownika `chords.json` (`D`, `G`, `A`) — fabryka nie może produkować danych, które nie przechodzą walidacji z E3-08.
5. `seed(ziarno: number)`: deterministyczny generator liczb (np. `mulberry32`) — te same dane przy tym samym ziarnie, co czyni nieudane testy powtarzalnymi.
6. Wszystkie fabryki zwracają obiekty zgodne ze schematami zod z F-03; dodaj test, który przepuszcza każdy wynik przez schemat.
7. Nie twórz fabryk dla danych, których nie ma w modelu — fabryka to nie miejsce na „przyszłe pola”.

**Kontrakt / interfejsy:**
- `makePilgrimage(overrides?: Partial<Pilgrimage>): Pilgrimage`; analogicznie `makeParticipant`, `makeSong`, `makePrayer`, `makeDay`, `makeEvent`, `makeMapPoint`, `makeUser`.
- `seed(ziarno: number): void` — resetuje licznik i ziarno; wywoływane w `beforeEach`.
- `resetFactories(): void` — zeruje licznik (np. między plikami testowymi).
- Dane fabryk MUSZĄ przechodzić schematy zod z `packages/shared` (test pilnujący).

**Testy (obowiązkowe):**
- `tests/factories/__tests__/factories.spec.ts`: (a) dwa wywołania `makeParticipant()` dają różne e-maile; (b) nadpisanie `status` działa i nie psuje pozostałych pól; (c) każda fabryka przechodzi odpowiedni schemat zod (`safeParse().success === true`).
- Test determinizmu: `seed(42)` + dwie serie fabryk dają identyczne obiekty; `seed(43)` daje inne.
- Test negatywny: fabryka nie tworzy pól `healthNotes` ani `pesel` z wartościami innymi niż `null`, dopóki nie zostaną nadpisane (ochrona przed przypadkowym rozlaniem danych wrażliwych po testach).
- Komenda: `npm run test --project shared -- factories`.

**Kryteria akceptacji:**
- [ ] Fabryki istnieją w jednym katalogu i są używane przez testy jednostkowe, integracyjne i E2E (brak lokalnych odpowiedników).
- [ ] Dane są fikcyjne: domena `example.com`, nazwiska oczywiście przykładowe.
- [ ] Każda fabryka przechodzi walidację zod.
- [ ] Ziarno losowości czyni przebiegi powtarzalnymi.

**Dowód wykonania (wymagany w PR):**
- `npm run test --project shared -- factories` → wklejony wynik.
- Wklejony przykład użycia fabryki w teście integracyjnym.
- Wklejony wynik `grep -rn "example.com" tests/factories | head`.

**ADR:** ADR-0006 pkt 9 (fabryki w `tests/factories/`), ADR-0010 pkt 1 (dane fikcyjne), AGENTS.md §5.
**Ryzyka / uwagi:** Fabryki mają tendencję do rozrastania się w „drugi model danych” — trzymaj je minimalne i zgodne ze schematami. Nie dodawaj fabryk dla danych, które nie istnieją w bazie.

---

## T-04 — Strategia danych testowych i seed fixtures

**Cel:** istnieje jedna strategia danych: idempotentny seed dla środowiska deweloperskiego i ten sam zestaw fikstur dla testów integracyjnych oraz E2E, z walidacją schematu i bez danych osobowych.

**Kontekst:** ADR-0002 pkt 5 wymaga seeda w `apps/api/seed/seed.mjs` idempotentnego (wielokrotne uruchomienie nie duplikuje rekordów). ADR-0010 pkt 1 zakazuje rzeczywistych danych osobowych w seedach. Bez wspólnych fikstur testy E2E i integracyjne rozjadą się z seedem, a „dane, na których test przechodzi u mnie” przestaną istnieć w CI.

**Zależy od:** T-02, T-03

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `tests/fixtures/seed.fixture.json` | jedno źródło danych demonstracyjnych (pielgrzymki, grupy, treści, plan, punkty) |
| zmień | `apps/api/seed/seed.mjs` | wczytuje fiksturę, waliduje zod, upsert po `slug`/`id` (idempotentnie) |
| utwórz | `tests/integration/helpers/seed.ts` | `seedDatabase(fixture?)` dla testów integracyjnych |
| utwórz | `docs/architecture/testy.md` | opis strategii: poziomy, dane, kiedy używać fabryk, a kiedy fikstur |
| zmień | `.github/workflows/ci.yml` | krok `npm run pb:seed` przed E2E (D-07) |

**Jak to zrobić (kroki):**
1. `seed.fixture.json`: dwie pielgrzymki (jedna aktywna, jedna zakończona — potrzebna do testu retencji), trzy grupy, ośmiu uczestników (w tym jeden z `healthNotes` i zgodą na dane o zdrowiu), pięć pieśni z akordami ze słownika, pięć modlitw, dwa dni z sześcioma wydarzeniami, trzy punkty mapy, dwie aktualności, dwa dokumenty, trzy osoby kontaktowe.
2. Waliduj fiksturę schematami zod przy wczytywaniu — błąd w fiksturze ma zatrzymać seed z konkretnym wskazaniem pola, a nie utworzyć połowę danych.
3. `seed.mjs`: upsert po kluczu naturalnym (`slug` dla treści, `id` dla pozostałych), znacznik `seeded_at` w rekordach demonstracyjnych; drugie uruchomienie ma nie tworzyć duplikatów ani nie nadpisywać zmian wykonanych ręcznie w panelu (tryb `--force` do nadpisania).
4. `seedDatabase(fixture?)` dla testów integracyjnych: wstawia dane przez API z sesją administratora, zwraca mapę `slug → id` do użycia w asercjach.
5. Uczestnicy demonstracyjni nie mają kont użytkowników poza dwoma: `uczestnik@example.com` (rola `user`) i `organizator@example.com` (rola `admin`) — potrzebne do scenariuszy E2E. Hasła nie istnieją (OTP, ADR-0003); kody OTP w testach pochodzą z atrapy mailera (T-08).
6. `docs/architecture/testy.md`: tabela „poziom → narzędzie → dane → czas wykonania” spójna z ADR-0006 oraz zasada: fabryki do testów jednostkowych i kontraktowych, fikstury do integracyjnych i E2E.
7. Zakaz importowania fikstur w kodzie produkcyjnym (test skanujący importy).

**Kontrakt / interfejsy:**
- `seedDatabase(fixture = seedFixture): Promise<SeedIndex>`; `interface SeedIndex { pilgrimages: Record<string, string>; participants: Record<string, string>; songs: Record<string, string>; events: Record<string, string> }` (mapowanie klucza fikstury na identyfikator w bazie).
- Konta testowe: `uczestnik@example.com` (`user`), `organizator@example.com` (`admin`) — wyłącznie środowiska testowe i deweloperskie.
- `apps/api/seed/seed.mjs`: flagi `--force` (nadpisz), `--dry-run` (pokaż plan bez zapisu).

**Testy (obowiązkowe):**
- `tests/integration/__tests__/seed.integration.spec.ts`: (a) dwa uruchomienia seeda dają tę samą liczbę rekordów (idempotencja); (b) `--dry-run` nie zmienia bazy; (c) fikstura z brakującym wymaganym polem zatrzymuje seed z komunikatem wskazującym pole.
- Test spójności: każdy akord użyty w fiksturze pieśni istnieje w słowniku `chords.json` (przeniesienie niezmiennika z `check-chords.mjs` — audyt, inwentarz plików).
- Test negatywny: fikstura nie zawiera wzorców PESEL ani adresów e-mail poza domeną `example.com` (współdzielony z T-14).
- Komenda: `npm run test:integration -- seed` oraz `npm run pb:seed -- --dry-run`.

**Kryteria akceptacji:**
- [ ] `npm run pb:seed` uruchomiony dwa razy nie duplikuje rekordów.
- [ ] Fikstura przechodzi walidację schematem i jest używana zarówno przez seed, jak i przez testy integracyjne oraz E2E.
- [ ] Dane demonstracyjne nie zawierają danych osobowych (poza fikcyjnymi z `example.com`).
- [ ] `docs/architecture/testy.md` opisuje strategię i jest zgodny z ADR-0006.

**Dowód wykonania (wymagany w PR):**
- `npm run pb:seed && npm run pb:seed` → wklejone dwie odpowiedzi z identycznymi liczbami rekordów.
- `npm run test:integration -- seed` → wklejony wynik.
- Wklejona tabela z `docs/architecture/testy.md`.

**ADR:** ADR-0002 pkt 5 (idempotentny seed), ADR-0006 pkt 9 (dane testowe), ADR-0010 pkt 1 (zakaz danych osobowych).
**Ryzyka / uwagi:** Fikstura rośnie razem z modelem — każde nowe pole wymaga aktualizacji fikstury, inaczej seed zacznie failować (co jest zamierzone, ale trzeba o tym pamiętać). Nie używaj fikstur w kodzie produkcyjnym.

---

## T-05 — MSW dla kontraktów API

**Cel:** testy jednostkowe i komponentowe nie wychodzą do sieci — MSW obsługuje wszystkie endpointy używane przez `packages/api-client`, a nieobsłużone żądanie kończy test błędem.

**Kontekst:** AGENTS.md §9.3 wymaga, żeby testy nie wychodziły do sieci; ADR-0006 poziom 3 wskazuje MSW dla kontraktów. Prototyp nie miał żadnych mocków HTTP — `mock-server.mjs` to tymczasowy serwer Node (`legacy/pielgrzym-vue/mock-server.mjs`), którego nie da się użyć w testach. Bez trybu `onUnhandledRequest: 'error'` testy „przechodzą”, nie wykonując żadnego żądania.

**Zależy od:** T-01, T-03, F-04

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `tests/mocks/handlers.ts` | handlery dla kolekcji konfiguracyjnych, uczestników i auth |
| utwórz | `tests/mocks/server.ts` | `setupServer(...handlers)` z `onUnhandledRequest: 'error'` |
| utwórz | `tests/mocks/fixtures/pilgrimage-api.json` | odpowiedzi wzorcowe (kształt PocketBase) |
| zmień | `tests/setup/vitest.setup.ts` | `beforeAll(server.listen)`, `afterEach(server.resetHandlers)`, `afterAll(server.close)` |

**Jak to zrobić (kroki):**
1. Handlery dla: `GET /api/collections/pilgrimages/records`, `…/songs/records`, `…/prayers/records`, `…/days/records`, `…/events/records`, `…/map_points/records`, `…/news/records`, `…/documents/records`, `…/contact_persons/records`, `…/participants/records` (GET/POST/PATCH), `POST /api/collections/users/request-otp`, `POST /api/collections/users/auth-with-otp`.
2. Odpowiedzi buduj z fikstur (T-03/T-04) przez funkcję `pbList(items)` zwracającą kształt `{ page, perPage, totalItems, totalPages, items }` — dokładnie taki, jaki zwraca PocketBase.
3. `onUnhandledRequest: 'error'` — każde żądanie bez handlera failuje test z wypisaniem URL-a. Dzięki temu brak mocka jest widoczny od razu.
4. Warianty błędów jako osobne eksporty: `handlersTimeout` (opóźnienie > 3 s, do testu timeoutu z F-04), `handlersUnauthorized` (401), `handlersForbidden` (403), `handlersServerError` (500), `handlersValidationError` (400 z `data` wskazującym pola).
5. `server.use(...)` w pojedynczych testach nadpisuje domyślne handlery — nie twórz globalnych „trybów awarii”, bo testy przestają być izolowane.
6. Handlery nie mogą zwracać danych osobowych spoza fikstur — żadnych wymyślonych adresów poza `example.com`.

**Kontrakt / interfejsy:**
- `export const handlers: HttpHandler[]`, `export const server: SetupServer`, `pbList<T>(items: T[], overrides?): PocketBaseListResponse<T>`.
- Eksporty wariantów: `handlersTimeout`, `handlersUnauthorized`, `handlersForbidden`, `handlersServerError`, `handlersValidationError`.
- Zasada: test, który chce innej odpowiedzi, używa `server.use()` lokalnie; zmiana globalnych handlerów wymaga uzasadnienia w PR.

**Testy (obowiązkowe):**
- `packages/api-client/src/__tests__/msw.spec.ts`: (a) `contentRepo.songs('p1')` zwraca dane z handlera; (b) żądanie do nieobsłużonego URL-a failuje test (asercja na komunikat MSW); (c) `handlersValidationError` mapuje się na `AppError.kind = 'validation'` z `details`.
- Test izolacji: dwa testy pod rząd używające `server.use()` nie wpływają na siebie (`resetHandlers` w `afterEach`).
- Test negatywny: brak wywołań sieciowych w teście komponentu, który czyta dane z cache (0 żądań przy drugim renderze).
- Komenda: `npm run test --project api-client -- msw`.

**Kryteria akceptacji:**
- [ ] Żaden test nie wykonuje realnego żądania HTTP (MSW w trybie `error`).
- [ ] Kształt odpowiedzi w handlerach odpowiada kształtowi PocketBase (weryfikowany testem T-09).
- [ ] Warianty błędów są dostępne jako eksporty i używane w testach F-04.
- [ ] Fikstury mocków nie zawierają danych osobowych.

**Dowód wykonania (wymagany w PR):**
- `npm run test --project api-client -- msw` → wklejony wynik.
- Wklejony fragment `server.ts` z `onUnhandledRequest: 'error'`.
- Wklejony wynik testu failującego przy nieobsłużonym URL-u (dowód, że tryb działa).

**ADR:** ADR-0006 poziom 3 (MSW dla kontraktów), AGENTS.md §9.3 (testy nie wychodzą do sieci).
**Ryzyka / uwagi:** Ręcznie utrzymywane mocki rozjeżdżają się z API — dlatego T-09 porównuje kontrakt klienta z prawdziwym PocketBase, a mocki mają być generowane z tych samych fikstur. Gdy zmienia się kontrakt API, aktualizujesz fikstury, nie handlery.

---

## T-06 — Testy reguł dostępu (pozytywne i negatywne)

**Cel:** każda kolekcja ma test, który dowodzi, że użytkownik widzi wyłącznie swoje dane, organizator wyłącznie dane swojej pielgrzymki, a osoba niezalogowana niczego — wraz z przypadkami negatywnymi, które failują po wyłączeniu reguł.

**Kontekst:** AGENTS.md §9.2 i ADR-0006 pkt 2 nazywają ten test najważniejszym w projekcie: błąd w regule dostępu oznacza, że pielgrzym jednej pielgrzymki widzi dane innej, a system przetwarza dane osobowe, w tym dane o zdrowiu (ADR-0010). W prototypie nie ma ani użytkowników, ani reguł — wszystko jest publiczne, bo dane leżą w bundlu. Dziś nie istnieje żaden test, który by to sprawdzał.

**Zależy od:** T-02, T-04

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `tests/integration/access-rules/participants.integration.spec.ts` | reguły dla uczestników i zgód |
| utwórz | `tests/integration/access-rules/pilgrimages.integration.spec.ts` | widoczność pielgrzymek i grup |
| utwórz | `tests/integration/access-rules/content.integration.spec.ts` | treści publiczne i ukryte |
| utwórz | `tests/integration/access-rules/admin.integration.spec.ts` | panel: użytkownicy, log dostępu, eksport |
| utwórz | `docs/architecture/reguly-dostepu.md` | tabela „kolekcja → kto może → czego nie może” |

**Jak to zrobić (kroki):**
1. Dla każdej kolekcji zapisz dwa testy: pozytywny (uprawniony widzi) i negatywny (nieuprawniony NIE widzi — odpowiedź pusta, `403` albo `404`, ale nigdy dane innego użytkownika).
2. Uczestnicy: (a) `uczestnikA@example.com` widzi wyłącznie własny rekord w `participants`; (b) `uczestnikB@example.com` nie widzi rekordu `A` (lista pusta, nie błąd 500); (c) `organizator@example.com` widzi wszystkich uczestników swojej pielgrzymki, ale nie uczestników drugiej pielgrzymki z fikstury; (d) osoba niezalogowana nie widzi niczego.
3. Zgody (`consents`): uczestnik widzi wyłącznie własne zgody; organizator widzi zgody uczestników swojej pielgrzymki; nikt nie może modyfikować zgody po zapisie (tylko dodanie nowej wersji).
4. Log dostępu (`access_logs`): zapis wyłącznie po stronie serwera; odczyt tylko dla roli `admin`; próba zapisu z klienta kończy się `403`.
5. Użytkownicy (`users`): użytkownik widzi wyłącznie własny rekord; lista użytkowników tylko dla `admin`; próba ustawienia sobie roli `admin` przez użytkownika kończy się `403` (test eskalacji uprawnień).
6. Treści (`songs`, `prayers`, `days`, `events`, `map_points`, `news`, `documents`, `contact_persons`): widoczne dla zalogowanych uczestników danej pielgrzymki; rekordy niepublicowane (`published = false`) niewidoczne dla roli `user`, widoczne dla `admin`; zapis wyłącznie dla `admin`.
7. Panel: eksport uczestników i wejście na listę tworzą wpis w `access_logs` (patrz E3-12), a rola `user` nie może wywołać tych operacji.
8. Dowód „test umie failować”: w jednym teście (`access-rules/_disabled-rules.integration.spec.ts`) celowo użyj klienta z regułami wyłączonymi dla kolekcji testowej i pokaż, że asercja negatywna failuje — to dokumentacja, że testy nie są pustymi przejściami (ADR-0006 pkt 10). Test oznacz `describe.skip` w CI z komentarzem wyjaśniającym, że uruchamia się ręcznie.
9. `docs/architecture/reguly-dostepu.md`: tabela kolekcja → rola → dozwolone operacje → warunek (np. `pilgrimage = @request.auth.pilgrimage`) i wskazanie pliku migracji, w którym reguła jest zdefiniowana.

**Kontrakt / interfejsy:**
- `asUser(email)` i `asAdmin()` z T-02; brak własnych helperów uwierzytelniania w tym katalogu.
- Konwencja nazw testów: `<kolekcja> — <rola> — <operacja> — <oczekiwany wynik>`, np. `participants — user B — list — pusta lista`.
- `docs/architecture/reguly-dostepu.md` generowane częściowo ręcznie; tabela MUSI wymieniać każdą kolekcję z `COLLECTIONS` (F-03).

**Testy (obowiązkowe):** — to zadanie w całości polega na testach; poniżej minimalny zakres:
- `tests/integration/access-rules/participants.integration.spec.ts`: cztery przypadki z kroku 2 plus próba `PATCH` cudzego rekordu (`403`/`404`, rekord niezmieniony w bazie).
- `tests/integration/access-rules/admin.integration.spec.ts`: eskalacja roli (`403`), odczyt `access_logs` przez `user` (pusto/`403`), zapis do `access_logs` z klienta (`403`).
- Test negatywny zbiorczy: żadna kolekcja z danymi osobowymi nie zwraca rekordów dla osoby niezalogowanej (pętla po kolekcjach z `COLLECTIONS`).
- Komenda: `npm run test:integration -- access-rules`.

**Kryteria akceptacji:**
- [ ] Każda kolekcja z `COLLECTIONS` ma co najmniej jeden test pozytywny i jeden negatywny.
- [ ] Żaden test nie wymaga wyłączenia reguł dostępu w kodzie produkcyjnym (AGENTS.md §5).
- [ ] Wyłączenie reguły w migracji powoduje czerwony test (dowód: wklejony przebieg po celowym wyłączeniu na kopii).
- [ ] Tabela w `docs/architecture/reguly-dostepu.md` pokrywa wszystkie kolekcje.

**Dowód wykonania (wymagany w PR):**
- `npm run test:integration -- access-rules` → wklejony wynik z liczbą przypadków.
- Wklejony przebieg po celowym wyłączeniu jednej reguły (testy negatywne czerwone) i po przywróceniu (zielone).
- Wklejona tabela z `docs/architecture/reguly-dostepu.md`.

**ADR:** ADR-0006 pkt 2 (test reguł dostępu obowiązkowy, negatywny ważniejszy od pozytywnego), ADR-0010 pkt 6 (zakres dostępu), AGENTS.md §9.2.
**Ryzyka / uwagi:** Testy negatywne muszą sprawdzać TREŚĆ odpowiedzi, nie tylko kod statusu — pusta lista przy statusie 200 jest poprawna, ale odpowiedź z cudzym rekordem przy 200 to błąd. Nie używaj konta administratora systemu do testów uczestnika (inne reguły).

---

## T-07 — Testy migracji na czystej bazie

**Cel:** każda migracja przechodzi na pustej bazie, a wynikowy schemat jest porównywany ze snapshotem — kolumny, typy, indeksy i reguły dostępu.

**Kontekst:** ADR-0006 pkt 8: „Migracja, która nie przechodzi na czystej bazie, blokuje merge”. ADR-0002 pkt 3 wymaga, żeby cała schema była odtwarzalna z plików `apps/api/migrations/*.js`. Prototyp nie ma bazy ani migracji — to pierwszy projekt, w którym ten mechanizm powstaje, więc test musi powstać razem z pierwszą migracją, a nie „kiedyś”.

**Zależy od:** T-02

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `tests/integration/migrations/clean-db.integration.spec.ts` | migracje na pustej bazie + snapshot schematu |
| utwórz | `tests/integration/migrations/expected-schema.json` | oczekiwany schemat (kolekcje, pola, typy, indeksy, reguły) |
| utwórz | `tests/integration/migrations/helpers.ts` | `freshDatabase()`, `dumpSchema()`, `diffSchema()` |
| utwórz | `scripts/update-schema-snapshot.mjs` | świadoma aktualizacja snapshotu z wypisaniem różnic |

**Jak to zrobić (kroki):**
1. `freshDatabase()`: usuń wolumen testowy, uruchom kontener od zera, wykonaj `migrate up` — dokładnie ścieżka, którą przejdzie nowe środowisko produkcyjne (D-14).
2. `dumpSchema()`: pobierz listę kolekcji i ich definicje przez API administratora (PocketBase udostępnia kolekcje na `/api/collections`), znormalizuj do deterministycznej postaci (sortowanie kluczy, pominięcie pól generowanych czasowo).
3. Porównaj z `expected-schema.json`; różnica failuje z czytelnym diffem (dodane/usunięte pole, zmieniony typ, zmieniona reguła).
4. Test idempotencji: drugie `migrate up` na tej samej bazie nie zmienia schematu i nie kończy się błędem.
5. Test kompatybilności wstecznej (ADR-0009 pkt 8): dla każdej migracji sprawdź, że nie usuwa kolumny w tym samym wydaniu, w którym ją dodaje — heurystyka: brak operacji `deleteField` na polu dodanym w tym samym pliku.
6. Aktualizacja snapshotu wyłącznie przez `scripts/update-schema-snapshot.mjs` z wypisaniem różnic w konsoli — zmiana snapshotu w PR jest widoczna w diffie i wymaga uzasadnienia.
7. Sprawdź, że test wykrywa brak indeksów: brak indeksu na `participants.pilgrimage` ma failować (wydajność listy uczestników zależy od tego indeksu).

**Kontrakt / interfejsy:**
- `freshDatabase(): Promise<void>`, `dumpSchema(): Promise<SchemaSnapshot>`, `diffSchema(expected, actual): SchemaDiff[]`.
- `interface SchemaSnapshot { collections: Record<string, { type: 'base' | 'auth'; fields: Record<string, string>; indexes: string[]; listRule: string | null; viewRule: string | null; createRule: string | null; updateRule: string | null; deleteRule: string | null }> }`
- Snapshot wersjonowany w repo: `tests/integration/migrations/expected-schema.json`.

**Testy (obowiązkowe):**
- `clean-db.integration.spec.ts`: (a) `migrate up` na pustej bazie kończy się sukcesem; (b) `dumpSchema()` równa się snapshotowi; (c) drugie uruchomienie nie zmienia schematu; (d) brak indeksu na relacji `pilgrimage` w `participants` powoduje różnicę.
- Test negatywny: celowe dodanie kolumny w migracji bez aktualizacji snapshotu → test czerwony z wypisanym polem.
- Komenda: `npm run test:integration -- migrations`.

**Kryteria akceptacji:**
- [ ] Test startuje z absolutnie pustej bazy (nowy wolumen) i przechodzi w CI.
- [ ] Snapshot obejmuje pola, indeksy i wszystkie cztery reguły dostępu dla każdej kolekcji.
- [ ] Różnica schematu jest wypisywana jako czytelny diff, nie jako „assert failed”.
- [ ] Migracja nieusuwalna wstecz jest blokowana testem heurystycznym.

**Dowód wykonania (wymagany w PR):**
- `npm run test:integration -- migrations` → wklejony wynik.
- Wklejony diff po celowej zmianie schematu bez aktualizacji snapshotu.
- Wklejone logi `migrate up` na pustej bazie (wszystkie migracje zastosowane).

**ADR:** ADR-0006 pkt 8 (testy migracji blokują merge), ADR-0002 pkt 3 (schema wyłącznie z migracji), ADR-0009 pkt 8 (kompatybilność wstecz).
**Ryzyka / uwagi:** Snapshot trzeba aktualizować razem z każdą migracją — jeśli staniesz przed pokusą „zaktualizuję bez patrzenia”, najpierw sprawdź diff. Test heurystyczny nie zastępuje przeglądu migracji przez człowieka.

---

## T-08 — Test przepływu OTP bez prawdziwego SMTP

**Cel:** test dowodzi trzech własności kontraktu OTP: kod jest ważny 15 minut, ponowne żądanie nie unieważnia poprzedniego kodu, a kod jest zapisany w bazie (przeżywa restart procesu) — wszystko bez prawdziwego SMTP.

**Kontekst:** ADR-0003 pkt 2 i 3 są tu najważniejsze: kod ważny 15 minut liczony w UTC („zabezpieczenie przed błędem klasy »kod wygasa natychmiast«, który jest typową przyczyną frustracji w tym przepływie”), rekord kodu musi trafić do trwałej bazy, a ponowne żądanie nie unieważnia poprzedniego kodu, dopóki ten nie wygaśnie. ADR-0006 pkt 3 wymaga, żeby wysyłka była za interfejsem `Mailer` z atrapą zapisującą wiadomości do tablicy. Prototyp nie ma logowania ani testów, więc to pierwszy test tego przepływu.

**Zależy od:** T-02, T-04

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `tests/integration/auth/otp.integration.spec.ts` | trzy scenariusze kontraktu OTP |
| utwórz | `tests/integration/auth/mailer-stub.ts` | `StubMailer` zbierający wiadomości w tablicy |
| utwórz | `packages/shared/src/mailer/Mailer.ts` | interfejs `Mailer` i typ `MailMessage` |
| utwórz | `tests/integration/auth/helpers.ts` | `requestOtp(email)`, `extractCode(message)`, `advanceClock(ms)` |

**Jak to zrobić (kroki):**
1. `Mailer`: `interface Mailer { send(message: MailMessage): Promise<void> }`; `interface MailMessage { to: string; subject: string; text: string; sentAt: string }`. Implementacja produkcyjna (SMTP/API) i `StubMailer` w testach — interfejs musi być wstrzykiwany (AGENTS.md §9.3).
2. Scenariusz A (ważność): wyślij kod, sprawdź treść wiadomości z `StubMailer`; weryfikacja po 14 minutach (przesunięcie zegara) kończy się sukcesem, a po 16 minutach — błędem. Zegar wstrzykiwany, bez realnego czekania.
3. Scenariusz B (ponowna wysyłka): wyślij kod, następnie wyślij ponownie po 61 s (limit z ADR-0003 pkt 5); oba kody są ważne — weryfikacja starszym kodem kończy się sukcesem, a nowym także, dopóki nie wygasną. To jest wymaganie wprost z ADR-0003 pkt 3.
4. Scenariusz C (trwałość): wyślij kod, zrestartuj kontener PocketBase (`docker restart` lub `compose up -d --force-recreate`), zweryfikuj kod po restarcie — sukces. Kod zapisany wyłącznie w pamięci procesu nie przetrwałby restartu.
5. Scenariusz D (jednorazowość i limity prób): ten sam kod użyty drugi raz kończy się błędem; po pięciu błędnych próbach kod jest unieważniony i kolejna próba właściwym kodem też zawodzi (ADR-0003 pkt 4-5).
6. Scenariusz E (brak kodu w odpowiedzi): odpowiedź `request-otp` nie zawiera kodu ani informacji o istnieniu konta — asercja na ciało odpowiedzi i brak pola z kodem (pełny test enumeracji jest w R-09).
7. `extractCode(message)`: parsuje 6 cyfr z treści e-maila; jeśli nie znajdzie — test failuje z wypisaną treścią (bez logowania kodu w CI na produkcji, to środowisko testowe).
8. Nie używaj prawdziwego SMTP ani zewnętrznego dostawcy — testy muszą działać offline w CI.

**Kontrakt / interfejsy:**
- `interface Mailer { send(message: MailMessage): Promise<void> }`, `interface MailMessage { to: string; subject: string; text: string; sentAt: string }`.
- `class StubMailer implements Mailer { readonly messages: MailMessage[]; clear(): void; last(): MailMessage | null }`.
- `requestOtp(email: string): Promise<Response>`, `extractCode(message: MailMessage): string`, `advanceClock(ms: number): void`.
- Stałe z F-03: `OTP_TTL_MINUTES = 15`, `OTP_RESEND_SECONDS = 60`, `OTP_MAX_ATTEMPTS = 5` — testy powołują się na stałe, nie na „magiczne liczby”.

**Testy (obowiązkowe):**
- `otp.integration.spec.ts`: scenariusze A–E opisane w krokach 2–6, każdy jako osobny `it` z jednoznaczną nazwą po polsku.
- Test negatywny: kod z innego adresu e-mail nie loguje (`401`), a kod po 16 minutach nie loguje (`401`) — oba bez ujawniania przyczyny w odpowiedzi.
- Test wysyłki asynchronicznej (ADR-0003 pkt 3): awaria `Mailer` (`send` rzuca) nie kasuje kodu — weryfikacja kodem z poprzedniej wiadomości nadal działa.
- Komenda: `npm run test:integration -- auth/otp`.

**Kryteria akceptacji:**
- [ ] Trzy kluczowe scenariusze (ważność 15 min, ponowna wysyłka nie unieważnia, przeżycie restartu) przechodzą i są nazwane wprost.
- [ ] Testy nie dotykają prawdziwego SMTP i działają bez internetu.
- [ ] Zegar jest wstrzykiwany; w testach nie ma `sleep` ani realnego oczekiwania 15 minut.
- [ ] Kod OTP nie występuje w odpowiedzi API ani w logach aplikacji.

**Dowód wykonania (wymagany w PR):**
- `npm run test:integration -- auth/otp` → wklejony wynik z nazwami pięciu scenariuszy.
- Wklejony fragment `StubMailer` i treść przechwyconej wiadomości (kod zamaskowany wklejonym znakiem `*`).
- Wklejony log restartu kontenera w scenariuszu C.

**ADR:** ADR-0003 pkt 2, 3, 4 i 5 (ważność 15 min, brak unieważniania przy ponownej wysyłce, trwałość, limity prób), ADR-0006 pkt 3 (atrapa `Mailer`).
**Ryzyka / uwagi:** Restart kontenera w scenariuszu C wydłuża test — oznacz go tak, żeby można było uruchamiać samodzielnie (`-t "kod przeżywa restart"`). Limity po stronie serwera (R-08) są osobnym zadaniem; tutaj sprawdzasz kontrakt OTP, nie ochronę przed nadużyciem.

---

## T-09 — Test kontraktu api-client ↔ API

**Cel:** odpowiedzi prawdziwego PocketBase przechodzą przez mappery i schematy `packages/api-client` bez błędów walidacji — dla każdej kolekcji i każdego typu pola.

**Kontekst:** ADR-0006 poziom 3 określa testy kontraktowe jako warstwę między mockami a E2E. Ryzyko jest konkretne: mocki MSW (T-05) mogą zwracać kształt, którego API nigdy nie zwraca (albo odwrotnie), a mappery z F-03 odrzucą prawdziwe dane przy pierwszym uruchomieniu na środowisku. Prototyp nie ma typów ani walidacji, więc taki błąd objawiłby się dopiero u użytkownika w trasie.

**Zależy od:** T-02, T-05

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `tests/integration/contract/api-client.contract.integration.spec.ts` | każda metoda repozytorium przeciwko prawdziwemu API |
| utwórz | `tests/integration/contract/response-shape.json` | wzorzec kształtu odpowiedzi per kolekcja (klucze i typy) |
| zmień | `tests/mocks/fixtures/pilgrimage-api.json` | fikstury zsynchronizowane z kształtem z API |
| utwórz | `scripts/check-mocks-vs-api.mjs` | porównanie fikstur mocków z odpowiedzią API (uruchamiane w CI) |

**Jak to zrobić (kroki):**
1. Dla każdej metody repozytorium (F-04) wykonaj wywołanie przeciwko testowemu PocketBase z fiksturami (T-04) i sprawdź, że wynik ma `ok: true` — czyli że zod przyjął prawdziwy kształt.
2. Sprawdź typy pól, które łatwo pomylić: daty (string ISO, nie liczba), relacje (string ID, nie obiekt bez `expand`), pola opcjonalne (`null` vs brak klucza), liczby vs stringi (`distanceMeters`), tablice (`tips`, `tags`).
3. `response-shape.json`: dla każdej kolekcji zapisz klucze i typy; test porównuje kształt odpowiedzi z wzorcem — zmiana kontraktu API bez aktualizacji wzorca czerwienieje.
4. `check-mocks-vs-api.mjs`: pobiera po jednym rekordzie z każdej kolekcji i porównuje klucze z fiksturami MSW; różnica failuje w CI (job integracyjny, D-06).
5. Sprawdź mapowanie błędów na prawdziwych odpowiedziach: 401 (brak tokenu), 403 (reguła dostępu), 404 (nieistniejący rekord), 400 (walidacja) — każdy musi dać właściwy `AppError.kind`.
6. Sprawdź timeouts na prawdziwym API: żądanie z `timeoutMs: 1` musi zwrócić `kind: 'timeout'`, nie wyjątek.
7. Nie modyfikuj danych produkcyjnych — test pracuje wyłącznie na wolumenie testowym (T-02).

**Kontrakt / interfejsy:**
- `response-shape.json`: `{ "<kolekcja>": { "<pole>": "<typ>" } }`; typy: `string`, `number`, `boolean`, `string|null`, `string[]`.
- `checkMocksVsApi(): Promise<{ mismatches: Array<{ collection: string; key: string; where: 'mock' | 'api' }> }>`.
- Wynik testu kontraktu jest wymagany przy każdej zmianie migracji (D-14) jako część bramki.

**Testy (obowiązkowe):**
- `api-client.contract.integration.spec.ts`: (a) każda metoda `contentRepo.*` zwraca `ok: true` dla danych z fikstur; (b) `participantsRepo.getMine()` zwraca rekord zalogowanego użytkownika; (c) `authRepo.requestOtp` i `verifyOtp` zwracają oczekiwane kształty; (d) `timeoutMs: 1` daje `kind: 'timeout'`.
- Test negatywny: rekord z polem `startAt` jako liczba (sztucznie wstawiony) jest odrzucany przez schemat z `ok: false` i komunikatem wskazującym pole.
- Komenda: `npm run test:integration -- contract` oraz `node scripts/check-mocks-vs-api.mjs`.

**Kryteria akceptacji:**
- [ ] Każda metoda repozytorium ma test kontraktowy przeciwko prawdziwemu API.
- [ ] Fikstury mocków są zgodne z kształtem odpowiedzi API (kontrola skryptem w CI).
- [ ] Zmiana typu pola w API bez aktualizacji mapperów powoduje czerwony test.
- [ ] Testy nie modyfikują danych poza wolumenem testowym.

**Dowód wykonania (wymagany w PR):**
- `npm run test:integration -- contract` → wklejony wynik.
- `node scripts/check-mocks-vs-api.mjs` → wklejony wynik „0 mismatches”.
- Wklejony fragment `response-shape.json` dla kolekcji `events`.

**ADR:** ADR-0006 poziom 3 (testy kontraktowe), ADR-0002 pkt 3 (kształt danych z migracji).
**Ryzyka / uwagi:** Testy kontraktowe są wolniejsze od jednostkowych — trzymaj je w konfiguracji integracyjnej. Wzorzec kształtu trzeba aktualizować razem z migracją; jeśli staniesz przed pokusą „zaktualizuję bez patrzenia”, najpierw sprawdź, czy zmiana jest zamierzona.

---

## T-10 — Playwright E2E: konfiguracja i scenariusze krytyczne

**Cel:** Playwright uruchamia cztery scenariusze krytyczne na prawdziwym stosie (web + admin + PocketBase + Caddy): logowanie OTP, zapis na pielgrzymkę, podgląd uczestników w panelu i deep-link z odświeżeniem.

**Kontekst:** ADR-0006 poziom 4 wylicza dokładnie te ścieżki i wymaga Chromium oraz WebKit na mobile („Playwright na WebKit łapie problemy specyficzne dla iPhone'ów, których używa większość użytkowników”). Prototyp nie ma żadnego testu E2E (audyt poz. 2). ADR-0007, konsekwencje negatywne, wymaga testu, który wchodzi bezpośrednio na głęboki adres i odświeża stronę — bez tego fallback SPA w Caddy jest niesprawdzony.

**Zależy od:** F-02, F-07, F-10, E3-04, D-01

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `playwright.config.ts` | projekty `chromium`, `webkit`, `mobile-safari`; `baseURL`; `webServer` na compose |
| utwórz | `tests/e2e/login-otp.spec.ts` | logowanie kodem z atrapy mailera |
| utwórz | `tests/e2e/registration.spec.ts` | zapis na pielgrzymkę ze zgodami |
| utwórz | `tests/e2e/admin-participants.spec.ts` | tabela uczestników i kontekst pielgrzymki |
| utwórz | `tests/e2e/deep-link-refresh.spec.ts` | głęboki adres + odświeżenie + 404 |
| utwórz | `tests/e2e/helpers/auth.ts` | `loginAs(page, email)` przez endpoint testowy odczytu kodu |

**Jak to zrobić (kroki):**
1. `playwright.config.ts`: `use.baseURL` z `E2E_BASE_URL` (domyślnie `http://localhost:8080`), `trace: 'on-first-retry'`, `screenshot: 'only-on-failure'`, `retries: 1` w CI i `0` lokalnie; projekt `chromium` (desktop 1280×800) i `mobile-safari` (iPhone 13) — zgodnie z ADR-0006.
2. `webServer`: `docker compose -f infra/docker/docker-compose.yml up -d --build` z `reuseExistingServer: !process.env.CI` i oczekiwaniem na `/healthz`.
3. Kod OTP w testach: użyj endpointu testowego, który zwraca ostatnią wiadomość z `StubMailer` — dostępny WYŁĄCZNIE, gdy `VITE_APP_ENV !== 'production'` i `E2E_TEST_HOOKS=1`. Endpoint musi być wyłączony na produkcji (test negatywny: przy `VITE_APP_ENV=production` zwraca 404).
4. `login-otp.spec.ts`: e-mail → kod → widok `/plan`; dodatkowo: odświeżenie na ekranie kodu zachowuje odliczanie (F-07), a kod wygasły pokazuje komunikat.
5. `registration.spec.ts`: wypełnienie formularza, zaznaczenie zgody, wysłanie, potwierdzenie; wariant z brakiem zgody na dane o zdrowiu (przycisk nieaktywny).
6. `admin-participants.spec.ts`: logowanie organizatora, wybór pielgrzymki, tabela uczestników, sortowanie po nazwisku, filtr statusu, otwarcie rekordu; sprawdzenie, że nazwa pielgrzymki jest widoczna.
7. `deep-link-refresh.spec.ts`: wejście na `/spiewnik/<slug>` i `/admin/pielgrzymki/<id>/uczestnicy` bezpośrednio (bez nawigacji klikanej), `page.reload()`, asercja na poprawny widok; osobny przypadek: `/nie-ma-takiej` → widok 404.
8. Zakaz `sleep`/`waitForTimeout` (ADR-0006 pkt 5) — czekaj na warunki: `expect(locator).toBeVisible()`, `expect(page).toHaveURL()`.
9. Selektory wyłącznie przez `data-testid` (ADR-0006 pkt 4) — żadnych klas CSS ani tekstów, które zmieniają się przy tłumaczeniu.
10. Dane testowe: fikstury z T-04, konta `uczestnik@example.com` i `organizator@example.com`; testy nie tworzą danych, które psują kolejne przebiegi (sprzątanie w `afterEach` albo reset bazy w `globalSetup`).

**Kontrakt / interfejsy:**
- `loginAs(page: Page, email: string): Promise<void>` — wykonuje pełny przepływ OTP z użyciem endpointu testowego.
- `E2E_BASE_URL` (domyślnie `http://localhost:8080`), `E2E_TEST_HOOKS=1` włączający endpoint odczytu kodu.
- Endpoint testowy: `GET /api/ordynariat/test/last-otp?email=…` — tylko dla środowisk nieprodukcyjnych, zwraca kod z ostatniej wiadomości; wymaga E1 (hook).
- `data-testid` używane w scenariuszach: `login-email-input`, `login-submit`, `otp-code-input`, `registration-form`, `registration-submit`, `admin-participants-table`, `admin-row-<id>`, `admin-context-name`.

**Testy (obowiązkowe):** — to zadanie w całości polega na testach; minimalny zakres:
- Cztery pliki scenariuszy z kroków 4–7, każdy uruchamiany na `chromium` i `mobile-safari`.
- Test negatywny: endpoint testowy OTP zwraca 404, gdy `VITE_APP_ENV=production`.
- Komenda: `npx playwright test`; szybki przebieg roboczy: `npx playwright test tests/e2e/login-otp.spec.ts --project=chromium`.

**Kryteria akceptacji:**
- [ ] Cztery scenariusze krytyczne przechodzą na Chromium i WebKit.
- [ ] W testach nie ma `sleep` ani `waitForTimeout`; selektory są wyłącznie `data-testid`.
- [ ] Deep-link z odświeżeniem działa także w panelu pod `/admin/`.
- [ ] Endpoint testowy OTP jest niedostępny w trybie produkcyjnym.

**Dowód wykonania (wymagany w PR):**
- `npx playwright test` → wklejone podsumowanie z liczbą testów i projektów.
- Zrzut ekranu raportu HTML Playwright (lub artefaktu `playwright-report`).
- Wklejony wynik testu negatywnego dla endpointu OTP w trybie produkcyjnym.

**ADR:** ADR-0006 poziom 4 i pkt 4-5 (Chromium + WebKit, `data-testid`, zakaz `sleep`), ADR-0007 (fallback SPA i deep-link), ADR-0009 (E2E przeciwko compose).
**Ryzyka / uwagi:** Endpoint testowy OTP to celowa furtka — musi być wyłączona na produkcji i objęta testem negatywnym, inaczej staje się luką. Nie używaj prawdziwych adresów e-mail w testach E2E.

---

## T-11 — E2E offline

**Cel:** test dowodzi, że po pierwszej wizycie online aplikacja działa bez sieci: powłoka, fonty, ikony, plan, śpiewnik i modlitwy renderują się z cache, a zapis wykonany offline trafia do kolejki i wysyła się po odzyskaniu połączenia.

**Kontekst:** ADR-0006 poziom 4 wymienia „pracę offline” jako scenariusz E2E, a ADR-0005 stawia offline-first jako wymaganie produktowe („aplikacja działa w lesie bez zasięgu”). Audyt PWA poz. 1-3 pokazuje, że dziś offline nie działa w ogóle dla fontów i ikon, a brak fallbacku powoduje `Response.error()` zamiast czytelnego komunikatu. Bez testu offline regresja w service workerze przejdzie niezauważona — dokładnie tak, jak w prototypie.

**Zależy od:** T-10, P-04

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `tests/e2e/offline.spec.ts` | scenariusze offline |
| utwórz | `tests/e2e/helpers/offline.ts` | `goOffline(page)`, `goOnline(page)`, `waitForServiceWorker(page)` |
| zmień | `playwright.config.ts` | projekt `chromium-offline` z `serviceWorkers: 'allow'` |

**Jak to zrobić (kroki):**
1. `waitForServiceWorker(page)`: czeka, aż `navigator.serviceWorker.controller` będzie różny od `null` (bez `sleep`) — warunek konieczny, bo przed przejęciem kontroli offline nie zadziała.
2. `goOffline(page)`: `context.setOffline(true)`; `goOnline`: `setOffline(false)`.
3. Scenariusz 1 (powłoka i dane): wejdź online na `/plan` i `/spiewnik`, poczekaj na SW, przełącz offline, przeładuj `/plan` — plan renderuje się z cache, widoczny pasek offline i „dane z HH:MM”.
4. Scenariusz 2 (fonty i ikony): offline sprawdź, że element z ikoną ma `font-family` zawierające `Material Symbols` i że `textContent` nie zawiera ligatury (np. „menu”) — to dokładnie regresja z `index.html:11-12` i `sw.js:21`.
5. Scenariusz 3 (zapis offline): offline wypełnij formularz zapisu i wyślij — pojawia się komunikat o kolejce; wróć online, poczekaj na pasek „Zapisano”; sprawdź w panelu (albo przez API), że zgłoszenie istnieje dokładnie jedno.
6. Scenariusz 4 (brak cache): nowy kontekst przeglądarki bez wcześniejszej wizyty, offline, wejście na `/plan` — widoczny czytelny komunikat offline, brak białego ekranu i brak `Response.error()` w konsoli.
7. Sprawdź, że żądanie do `/api/collections/participants/records` offline NIE zwraca danych z cache (NetworkOnly — P-03) — asercja na brak wpisu w Cache Storage.
8. Uruchom scenariusze na `chromium` (WebKit ma ograniczone wsparcie `setOffline` w niektórych wersjach — jeśli zawiedzie, udokumentuj to w komentarzu i ogranicz projekt).

**Kontrakt / interfejsy:**
- `waitForServiceWorker(page): Promise<void>`, `goOffline(page): Promise<void>`, `goOnline(page): Promise<void>`.
- Projekt Playwright `chromium-offline` z `serviceWorkers: 'allow'` i `baseURL` z `E2E_BASE_URL`.
- Asercje na Cache Storage przez `page.evaluate(() => caches.keys())` — używane do sprawdzenia, czego NIE ma w cache.

**Testy (obowiązkowe):**
- `tests/e2e/offline.spec.ts`: cztery scenariusze z kroków 3–6 plus kontrola braku danych osobowych w cache (krok 7).
- Test negatywny: świeży kontekst offline pokazuje komunikat, nie pusty ekran; brak błędów `TypeError`/`Response.error` w konsoli (nasłuch `page.on('pageerror')`).
- Komenda: `npx playwright test tests/e2e/offline.spec.ts --project=chromium-offline`.

**Kryteria akceptacji:**
- [ ] Plan i śpiewnik działają offline po pierwszej wizycie online.
- [ ] Ikony i czcionka renderują się offline (brak ligatur jako tekstu).
- [ ] Zapis offline trafia do kolejki i wysyła się po powrocie sieci dokładnie raz.
- [ ] Dane osobowe nie są obecne w Cache Storage.

**Dowód wykonania (wymagany w PR):**
- `npx playwright test tests/e2e/offline.spec.ts --project=chromium-offline` → wklejony wynik.
- Zrzuty ekranu: plan offline z paskiem „dane z HH:MM”, ikony offline, komunikat o kolejce zapisu.
- Wklejony wynik `caches.keys()` i lista wpisów (bez `participants`).

**ADR:** ADR-0005 (offline-first, NetworkOnly dla danych osobowych), ADR-0006 poziom 4 (scenariusz offline), ADR-0010 pkt 6 (brak danych osobowych w cache).
**Ryzyka / uwagi:** Test offline jest najbardziej podatny na niestabilność — używaj warunków (`waitForFunction`), nie opóźnień. Service worker wymaga kontekstu, w którym wcześniej załadowano aplikację online; nie da się przetestować offline „na zimno” bez wcześniejszej wizyty (i to jest zgodne z ADR-0005).

---

## T-12 — axe-core: testy dostępności w E2E

**Cel:** każda kluczowa trasa jest skanowana przez axe-core w Playwright, a naruszenia o wadze `serious` i `critical` blokują merge.

**Kontekst:** ADR-0006 pkt 7 wymaga `axe-core` w E2E jako części bramki CI dla `apps/web`; ADR-0004 wskazuje WCAG 2.1 AA jako wymaganie, a AGENTS.md §1 opisuje odbiorców 30–70 lat. Audyt poz. 12 wylicza konkretne braki: `outline: none` bez zamiennika (`style.css:131`), brak etykiet, zakładki bez ról, drawer bez pułapki fokusu — a audyt poz. 13 pokazuje kontrast ~1,7:1 w trybie ciemnym. Test axe jest tanią siatką bezpieczeństwa dla tych wszystkich poprawek z F-21.

**Zależy od:** T-10, F-21

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `tests/e2e/a11y.spec.ts` | skan axe dla siedmiu tras |
| utwórz | `tests/e2e/helpers/axe.ts` | `scanPage(page, options)` i formatowanie wyników |
| zmień | `.github/workflows/ci.yml` | job `e2e` uruchamia także `a11y.spec.ts` (D-07) |
| zmień | `apps/web/src/features/auth/views/*.vue` | poprawki wskazane przez pierwszy przebieg (jeśli wystąpią) |

**Jak to zrobić (kroki):**
1. Dodaj zależność `@axe-core/playwright` (dev) i helper `scanPage`, który uruchamia `AxeBuilder` z regułami WCAG 2.1 AA (`wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`).
2. Skanuj trasy: `/logowanie`, `/logowanie/kod`, `/plan`, `/plan/:id`, `/spiewnik`, `/mapa`, `/zapis`, `/ustawienia` — w obu motywach (jasny i ciemny), bo kontrast różni się między nimi.
3. Skan uruchamiaj po ustabilizowaniu widoku (`await expect(locator).toBeVisible()`), nie po samym `goto`.
4. Filtruj wyniki: fail przy `serious` i `critical`; `moderate` i `minor` raportuj jako ostrzeżenia w artefakcie, ale nie blokuj merge (inaczej bramka stanie się hałaśliwa i zostanie wyłączona).
5. Każde naruszenie w raporcie podawaj z selektorem elementu i linkiem do reguły (`helpUrl`) — ułatwia naprawę juniorowi.
6. Dodaj osobny przypadek na fokus: przejdź `Tab` po widoku `/plan` i sprawdź, że każdy interaktywny element ma widoczny fokus (`:focus-visible`) — axe tego nie sprawdza w pełni.
7. Dodaj przypadek na modal: otwórz drawer, sprawdź `aria-modal`, zamknięcie `Esc` i powrót fokusu (współpraca z F-21).
8. Wyniki zapisuj jako artefakt CI (JSON + HTML), żeby regresję dało się porównać między przebiegami.

**Kontrakt / interfejsy:**
- `scanPage(page: Page, options?: { theme?: 'light' | 'dark' }): Promise<AxeResults>`.
- `expectNoSeriousViolations(results: AxeResults): void` — fail dla `serious`/`critical`, wypisanie pozostałych jako ostrzeżeń.
- Trasy objęte skanem (osiem) są stałą listą w `a11y.spec.ts` — nowa trasa wymaga dodania do listy w tym samym PR.

**Testy (obowiązkowe):**
- `tests/e2e/a11y.spec.ts`: osiem tras × dwa motywy; zero naruszeń `serious`/`critical`.
- Test fokusu: `Tab` przez `/plan` — każdy element interaktywny ma widoczny fokus (asercja na `outline-width`/`box-shadow`).
- Test modala: drawer ma `aria-modal="true"`, `Esc` zamyka, fokus wraca na przycisk otwierający.
- Test negatywny: celowe usunięcie `aria-label` z przycisku ikonowego albo obniżenie kontrastu poniżej 4,5:1 powoduje czerwony test axe (dowód: przebieg z naruszeniem `serious`).
- Komenda: `npx playwright test tests/e2e/a11y.spec.ts`.

**Kryteria akceptacji:**
- [ ] Skan ośmiu tras w dwóch motywach nie zgłasza naruszeń `serious`/`critical`.
- [ ] Raport axe jest artefaktem CI i zawiera linki do reguł.
- [ ] Fokus jest widoczny na każdym elemencie interaktywnym.
- [ ] Dodanie nowej trasy bez wpisu w `a11y.spec.ts` jest wychwytywane w przeglądzie (lista tras jest jawna).

**Dowód wykonania (wymagany w PR):**
- `npx playwright test tests/e2e/a11y.spec.ts` → wklejony wynik z liczbą skanów.
- Wklejony fragment raportu axe (brak naruszeń krytycznych) oraz lista ostrzeżeń.
- Zrzut ekranu widocznego fokusu na dwóch elementach.

**ADR:** ADR-0006 pkt 7 (axe-core jako bramka), ADR-0004 (Vuetify i WCAG 2.1 AA), ADR-0010 (brak danych osobowych w raportach — zrzuty z danymi fikcyjnymi).
**Ryzyka / uwagi:** axe nie wykrywa wszystkich problemów (kolejność fokusu, sens tekstów alternatywnych) — test jest uzupełnieniem przeglądu, nie zastępstwem. Nie wyłączaj reguł, żeby „przepchnąć” PR: jeśli reguła jest nieistotna, udokumentuj wyjątek w `docs/architecture/dostepnosc.md` (F-21) z uzasadnieniem.

---

## T-13 — Test brakujących kluczy i18n i pluralizacji

**Cel:** CI wychwytuje każdy klucz użyty w kodzie bez wartości w `pl.json` oraz każdy klucz w słowniku, którego nikt nie używa; osobny test pilnuje polskich form mnogich.

**Kontekst:** ADR-0008 pkt 3 zakazuje tekstów wpisanych na sztywno, a pkt 5 wymaga pluralizacji już w v1, bo „poprawianie jej później w 20 miejscach jest drogie”. Audyt poz. 20 pokazuje, że prototyp nie ma żadnej warstwy tłumaczeń — wszystkie teksty są w szablonach. Bez testu brakujący klucz objawi się użytkownikowi jako `songbook.title` w interfejsie (domyślne zachowanie `vue-i18n` przy braku klucza).

**Zależy od:** T-01, F-22

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `tests/unit/i18n/keys.spec.ts` | skan kluczy użytych i zdefiniowanych |
| utwórz | `tests/unit/i18n/plural.spec.ts` | polskie formy mnogie |
| utwórz | `tests/unit/i18n/helpers/collectKeys.ts` | parser `t('…')` i `t("…")` z plików `.vue` i `.ts` |

**Jak to zrobić (kroki):**
1. `collectKeys(glob)`: przejdź pliki `apps/web/src/**/*.{vue,ts}` i `apps/admin/src/**/*.{vue,ts}`, wyciągnij wywołania `t('…')`, `t("…")`, `t(`…`)` bez interpolacji oraz `$t('…')`; zwróć zbiór kluczy i zbiór plików, w których występują.
2. Test A: każdy użyty klucz istnieje w `pl.json` — fail z listą brakujących i miejscem użycia.
3. Test B: każdy klucz w `pl.json` jest używany — fail z listą nadmiarowych; klucze z prefiksem `__` są wyjątkiem (dynamiczne i rezerwa).
4. Test C: klucze używane dynamicznie (np. `t(`plan.type.${type}`)`) muszą mieć komplet wariantów — dla każdej wartości z unii `EventType` sprawdź istnienie klucza `plan.type.<wartość>`.
5. Test D (pluralizacja): `t('songbook.count', 1)` = „1 pieśń”, `2` = „2 pieśni”, `5` = „5 pieśni”, `22` = „22 pieśni”, `25` = „25 pieśni”; sprawdź też `1` dla rzeczownika żeńskiego i męskiego, jeśli takie klucze istnieją.
6. Test E (formatowanie): `d(new Date('2027-08-15T06:00:00Z'), 'short')` zwraca datę po polsku, `n(1234.5, 'decimal')` używa przecinka jako separatora dziesiętnego.
7. Nie skanuj `legacy/` — prototyp nie ma i18n i nie jest migrowany (ADR-0001).

**Kontrakt / interfejsy:**
- `collectKeys(patterns: string[]): Promise<{ used: Map<string, string[]>; dynamic: string[] }` — `used` mapuje klucz na pliki użycia; `dynamic` zawiera prefiksy kluczy budowanych dynamicznie.
- Konwencja: klucze dynamiczne oznaczane prefiksem `__` w `pl.json` (np. `__dynamic.plan.type`) lub wymieniane w `docs/architecture/i18n.md` (F-22).
- Testy działają bez sieci i bez przeglądarki (projekt `shared` albo `web` z `environment: 'node'`).

**Testy (obowiązkowe):**
- `keys.spec.ts`: brakujące klucze (fail z listą), nadmiarowe klucze (fail z listą), komplet wariantów dla `EventType`.
- `plural.spec.ts`: pięć przypadków liczebników plus dwa przypadki rodzaju gramatycznego.
- Test negatywny: dodanie do kodu `t('nie.ma.klucza')` powoduje fail z wypisaniem pliku i linii (dowód w PR).
- Komenda: `npm run test --project web -- i18n`.

**Kryteria akceptacji:**
- [ ] Brakujący klucz w kodzie zatrzymuje CI z podaniem pliku i linii.
- [ ] Nadmiarowy klucz w słowniku również zatrzymuje CI (z wyjątkiem prefiksu `__`).
- [ ] Polskie formy mnogie są sprawdzone dla 1, 2, 5, 22 i 25.
- [ ] Test działa w czasie < 5 s (bez uruchamiania przeglądarki).

**Dowód wykonania (wymagany w PR):**
- `npm run test --project web -- i18n` → wklejony wynik z liczbą sprawdzonych kluczy.
- Wklejony przebieg po celowym dodaniu nieistniejącego klucza (fail z plikiem i linią).
- Wklejony fragment `pluralizationRules` i wyniki dla pięciu liczebników.

**ADR:** ADR-0008 pkt 3 i 5 (zakaz tekstów na sztywno, pluralizacja), ADR-0006 pkt 10 (test musi umieć failować).
**Ryzyka / uwagi:** Test nadmiarowych kluczy bywa hałaśliwy przy kluczach budowanych dynamicznie — dlatego prefiks `__` i jawna lista w dokumentacji. Nie skanuj `legacy/`.

---

## T-14 — Test wykrywający dane osobowe i sekrety w seedach

**Cel:** CI skanuje seedy, fikstury, testy i dokumentację pod kątem wzorców danych osobowych (PESEL, e-mail poza domeną `example.com`/`example.org`) oraz sekretów (klucze API, tokeny), i blokuje merge przy trafieniu.

**Kontekst:** AGENTS.md §5 zakazuje danych osobowych i sekretów w repozytorium; ADR-0010 pkt 1 wskazuje wprost dług techniczny: „dodanie testu wykrywającego wzorce PESEL/e-mail w seedach (zadanie T-0x)”. Ryzyko jest realne i nieodwracalne — sekret w historii gita jest sekretem spalonym, a repozytorium jest współdzielone z agentami AI i kopiowane do środowisk CI.

**Zależy od:** T-04

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `tests/unit/security/no-pii-in-seeds.spec.ts` | skan plików danych i testów |
| utwórz | `scripts/check-seeds.mjs` | ten sam skan uruchamiany samodzielnie i w CI |
| utwórz | `.gitleaks.toml` (jeśli nie istnieje) | konfiguracja skanu sekretów (patrz D-17) |
| zmień | `.github/workflows/ci.yml` | krok `node scripts/check-seeds.mjs` w jobie `test` |

**Jak to zrobić (kroki):**
1. Skanuj pliki: `apps/api/seed/**`, `tests/fixtures/**`, `tests/factories/**`, `tests/e2e/**`, `docs/**/*.md`, `apps/web/src/locales/*.json`.
2. Wzorce danych osobowych: PESEL (11 cyfr z walidacją sumy kontrolnej — nie samo „11 cyfr”, bo to dałoby fałszywe trafienia), e-mail poza domenami `example.com`, `example.org`, `example.net`, numer telefonu w formacie `+48` z 9 cyframi poza zakresem `500-599` używanym w fiksturach, adres zamieszkania (ulica + numer) poza `ul. Przykładowa`.
3. Wzorce sekretów: `sk-`, `pk_`, `ghp_`, `github_pat_`, `xox[baprs]-`, `AKIA[0-9A-Z]{16}`, `-----BEGIN [A-Z ]*PRIVATE KEY-----`, ciągi 32+ znaków wyglądające jak base64/hex przy kluczach typu `password=`, `token=`, `secret=`, `api_key=`.
4. Wyjątki: dokumentacja może zawierać `example.com` i zamaskowane `j***@example.com`; pliki `node_modules`, `legacy/pielgrzym-vue/node_modules` i `dist` są pomijane; plik `.env.example` może zawierać wyłącznie wartości-placeholdery (`zmien-mnie-na-dlugie-haslo`).
5. Wynik: lista trafień z plikiem, numerem linii i rodzajem wzorca; exit code 1 przy jakimkolwiek trafieniu klasy „sekrет” oraz przy trafieniu PESEL/e-mail poza dozwoloną domeną.
6. Skan nie może logować pełnych trafień do publicznych logów CI — wypisuj zamaskowaną wartość (pierwsze 3 znaki + `***`).
7. Uruchamiaj ten sam skrypt w hooku `pre-commit` (husky jest już w `package.json` root) — szybka informacja przed commitem.

**Kontrakt / interfejsy:**
- `checkSeeds(rootDir: string): Promise<Finding[]>`; `interface Finding { file: string; line: number; kind: 'pesel' | 'email' | 'phone' | 'address' | 'secret'; maskedValue: string }`.
- Exit code 1 przy trafieniu; w trybie `--json` wynik jako JSON dla CI.
- Wyjątki w jednym miejscu: `scripts/check-seeds.config.json` (lista dozwolonych domen i wzorców-placeholderów) — zmiana dozwolonej domeny jest widoczna w diffie.

**Testy (obowiązkowe):**
- `tests/unit/security/no-pii-in-seeds.spec.ts`: (a) skan repozytorium zwraca zero trafień; (b) plik testowy z prawdziwym PESEL-em (fixture testowy generowany w pamięci) daje trafienie `pesel`; (c) e-mail `jan.kowalski@gmail.com` daje trafienie `email`, a `jan@example.com` nie.
- Test negatywny: ciąg `sk-` z 40 znakami w pliku testowym daje trafienie `secret`, a wyraz `sk-` sam w sobie (np. w komentarzu) nie daje trafienia fałszywego.
- Komenda: `npm run test --project shared -- security` oraz `node scripts/check-seeds.mjs`.

**Kryteria akceptacji:**
- [ ] Skan repozytorium kończy się zerem trafień.
- [ ] Dodanie prawdziwego adresu e-mail lub numeru PESEL do seeda zatrzymuje CI.
- [ ] W logach CI trafienia są zamaskowane.
- [ ] Skan uruchamia się także przed commitem (husky).

**Dowód wykonania (wymagany w PR):**
- `node scripts/check-seeds.mjs` → wklejony wynik „0 findings”.
- Wklejony przebieg po celowym dodaniu PESEL-a do fikstury (fail z zamaskowaną wartością).
- Wklejony fragment konfiguracji wyjątków.

**ADR:** ADR-0010 pkt 1 (zakaz danych osobowych w repo), AGENTS.md §5, ADR-0009 pkt 4 (skanowanie sekretów w CI — uzupełnienie D-17).
**Ryzyka / uwagi:** Zbyt szerokie wzorce (np. „11 cyfr”) dają fałszywe trafienia i skłaniają do wyłączania skanu — dlatego PESEL jest walidowany sumą kontrolną. Skan nie zastępuje przeglądu kodu: sekret bez charakterystycznego prefiksu może przejść.

---

## T-15 — Pokrycie kodu z progiem 70%

**Cel:** pokrycie linii dla `packages/shared` i `apps/api/hooks` wynosi co najmniej 70% i jest egzekwowane w CI; raport pokrycia jest artefaktem każdego przebiegu.

**Kontekst:** ADR-0006 pkt 6 ustala próg 70% dla `packages/shared` i `apps/api/hooks` oraz świadomie NIE wymaga progu dla widoków Vue („mierzenie pokrycia szablonów jest mylące”); dla widoków obowiązuje test E2E ścieżki głównej. Prototyp nie ma pomiaru pokrycia ani runnera (audyt poz. 2).

**Zależy od:** T-01, D-05

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| zmień | `vitest.workspace.ts` | konfiguracja `coverage` per projekt (v8, progi) |
| zmień | `.github/workflows/ci.yml` | krok pokrycia z publikacją artefaktu i komentarzem w PR |
| utwórz | `scripts/check-coverage.mjs` | kontrola progów dla projektów `shared` i `hooks` |
| zmień | `package.json` | skrypt `test:coverage` |

**Jak to zrobić (kroki):**
1. Włącz `coverage.provider: 'v8'`, `reporter: ['text', 'lcov', 'json-summary']`, `reportsDirectory: 'coverage/<projekt>'`.
2. Progi: dla projektu `shared` i dla testów `apps/api/hooks` ustaw `lines: 70`, `functions: 70`, `statements: 70`, `branches: 60` (gałęzie niżej świadomie — kod obsługi błędów bywa nieosiągalny w testach jednostkowych). Dla `apps/web` i `apps/admin` progi WYŁĄCZONE, ale raport zbierany.
3. `apps/api/hooks` to kod wykonywany w PocketBase (JavaScript bez modułów) — testuj go przez testy integracyjne (T-06, T-08) i wliczaj do pokrycia tylko pliki faktycznie ładowane; skonfiguruj `coverage.include` wskazujący na `apps/api/hooks/**/*.pb.js`.
4. `check-coverage.mjs`: czyta `coverage/*/coverage-summary.json` i failuje, gdy któryś próg nie jest spełniony; wypisuje tabelę „projekt → linie → próg”.
5. CI publikuje raport jako artefakt i wkleja podsumowanie w komentarz PR (`actions/github-script`); przy spadku pokrycia o więcej niż 2 punkty procentowe dodaj ostrzeżenie w komentarzu.
6. Nie podnoś progu „na zapas” — 70% to decyzja z ADR-0006; zmiana progu wymaga nowego ADR-a.
7. Wyklucz z pokrycia: pliki typów (`*.d.ts`), `index.ts` (barrel), pliki konfiguracyjne i `tests/**` — inaczej pomiar pokazuje fałszywie wysoki wynik.

**Kontrakt / interfejsy:**
- Progi obowiązujące: `packages/shared` ≥ 70% linii, `apps/api/hooks` ≥ 70% linii, gałęzie ≥ 60%; widoki Vue bez progu.
- `scripts/check-coverage.mjs` exit code 1 przy naruszeniu; wypisuje tabelę wyników.
- Artefakt CI: `coverage-report` (HTML + `coverage-summary.json`).

**Testy (obowiązkowe):**
- `scripts/__tests__/check-coverage.spec.ts`: podsumowanie z 65% linii → exit 1; z 72% → exit 0; brak pliku podsumowania → exit 1 z czytelnym komunikatem.
- Test konfiguracji: `vitest.workspace.ts` ma włączone progi dla projektów `shared` i `api-hooks`, a wyłączone dla `web` i `admin` (asercja na konfigurację).
- Test negatywny: dodanie pliku `packages/shared/src/nowy.ts` bez testu obniża pokrycie i powoduje fail (dowód w PR).
- Komenda: `npm run test:coverage && node scripts/check-coverage.mjs`.

**Kryteria akceptacji:**
- [ ] `npm run test:coverage` pokazuje ≥ 70% linii dla `packages/shared` i `apps/api/hooks`.
- [ ] CI blokuje merge przy spadku poniżej progu.
- [ ] Raport pokrycia jest artefaktem i pojawia się w komentarzu PR.
- [ ] Widoki Vue nie są objęte progiem, ale mają testy E2E ścieżek głównych (zgodnie z ADR-0006 pkt 6).

**Dowód wykonania (wymagany w PR):**
- `npm run test:coverage && node scripts/check-coverage.mjs` → wklejona tabela z procentami.
- Wklejony fragment komentarza CI z podsumowaniem pokrycia.
- Wklejony log faila po celowym usunięciu testu (spadek poniżej progu).

**ADR:** ADR-0006 pkt 6 (próg 70% dla `shared` i `hooks`, brak progu dla widoków), ADR-0009 pkt 1 (raport w CI).
**Ryzyka / uwagi:** Pokrycie nie jest celem samym w sobie (ADR-0006, „Neutralne”) — nie dopisuj testów bez asercji, żeby „dobić” próg; ADR-0006 pkt 10 zakazuje testów, które nie mogą failować.

---

## T-16 — Testy wydajnościowe i budżety w CI

**Cel:** wydajność jest mierzona nie tylko Lighthouse'em: test E2E mierzy czas do interaktywności i rozmiar zasobów na trasie krytycznej, a wyniki są porównywane z bazą i blokują regresję.

**Kontekst:** ADR-0006 pkt 7 umieszcza testy wydajnościowe w bramce CI razem z dostępnością; ADR-0005 pkt 7 definiuje budżety (LCP < 2,5 s na 4G, TTI < 3,5 s, initial JS < 250 kB gzip, CLS < 0,1). P-08 dostarcza konfigurację Lighthouse i kontrolę rozmiaru bundla — to zadanie dodaje pomiar w prawdziwej przeglądarce na trasie użytkownika i porównanie z poprzednim wydaniem, żeby wychwycić regresje, których pojedynczy przebieg Lighthouse nie pokaże (szum pomiarowy).

**Zależy od:** T-10, P-08

**Pliki do zmiany:**
| Akcja | Strona | Co się zmienia |
| --- | --- | --- |
| utwórz | `tests/e2e/performance.spec.ts` | pomiar LCP, TTI, CLS i rozmiaru transferu na trzech trasach |
| utwórz | `tests/e2e/helpers/performance.ts` | `collectMetrics(page)`, `assertBudgets(metrics)` |
| utwórz | `tests/lighthouse/baseline.json` | wartości bazowe do porównania |
| zmień | `.github/workflows/ci.yml` | job `lighthouse` uruchamia także testy wydajnościowe E2E |

**Jak to zrobić (kroki):**
1. `collectMetrics(page)`: po ustabilizowaniu widoku odczytaj z `PerformanceObserver` i `performance.getEntriesByType` wartości LCP, CLS, `domContentLoaded`, `loadEventEnd` oraz sumę transferowanych bajtów (`transferSize`) dla żądań z własnego originu.
2. Trasy pomiarowe: `/logowanie` (start zimny), `/plan` (trasa główna po zalogowaniu), `/spiewnik` (lista z wyszukiwaniem). Każda trasa mierzona trzy razy; do porównania bierz medianę (pojedynczy pomiar w CI jest zbyt niestabilny).
3. `assertBudgets(metrics)`: LCP ≤ 2500 ms, CLS ≤ 0,1, TTI (przybliżone przez czas do pierwszej interakcji po `loadEventEnd`) ≤ 3500 ms, initial JS ≤ 250 kB gzip.
4. `baseline.json`: `{ lcpMs, cls, initialJsKb }` aktualizowane wyłącznie świadomym commitem; test failuje, gdy LCP pogorszy się o więcej niż 15% albo CLS przekroczy 0,1.
5. Wyniki wypisz jako tabelę w logu CI i zapisz do artefaktu (JSON) — dzięki temu regresję widać w historii.
6. Testy wydajnościowe uruchamiaj na `chromium` z throttlingiem CPU 4× i siecią „Slow 4G” (CDP `Network.emulateNetworkConditions`) — bez throttlingu pomiar na maszynie CI nie odpowiada telefonowi w trasie.
7. Nie traktuj pojedynczego czerwonego przebiegu jako regresji: próg porównania z bazą ±15% ma pochłonąć szum; jeśli test jest niestabilny, popraw pomiar (więcej powtórzeń), a nie próg.

**Kontrakt / interfejsy:**
- `interface PerfMetrics { lcpMs: number; cls: number; ttiMs: number; initialJsKb: number; measuredAt: string }`
- `collectMetrics(page: Page, options?: { runs?: number }): Promise<PerfMetrics>` — zwraca medianę z `runs` przebiegów.
- `assertBudgets(metrics: PerfMetrics, baseline?: PerfMetrics): void` — rzuca z czytelnym komunikatem wskazującym naruszony budżet.
- `tests/lighthouse/baseline.json` jest jedynym miejscem z wartościami bazowymi.

**Testy (obowiązkowe):**
- `tests/e2e/performance.spec.ts`: trzy trasy po trzy pomiary; asercje budżetów i porównanie z bazą.
- Test jednostkowy `tests/e2e/helpers/__tests__/performance.spec.ts`: `assertBudgets` failuje przy LCP 3000 ms i przy CLS 0,15; przechodzi przy LCP 2000 ms i CLS 0,05; regresja LCP o 10% względem bazy przechodzi, o 20% — failuje.
- Test negatywny: przy wyłączonym throttlingu pomiar nadal mieści się w budżetach, ale raport oznacza brak throttlingu jako błąd konfiguracji.
- Komenda: `npx playwright test tests/e2e/performance.spec.ts`.

**Kryteria akceptacji:**
- [ ] Trzy trasy mają zmierzony LCP, CLS, TTI i rozmiar initial JS.
- [ ] Regresja LCP > 15% względem bazy blokuje merge.
- [ ] Pomiary są wykonywane z throttlingiem 4G i CPU 4×.
- [ ] Wyniki trafiają do artefaktu CI w formacie JSON.

**Dowód wykonania (wymagany w PR):**
- `npx playwright test tests/e2e/performance.spec.ts` → wklejona tabela wyników dla trzech tras.
- Wklejony fragment `baseline.json` i wynik porównania.
- Wklejony log faila po celowym spowolnieniu trasy (np. dodanie dużego zasobu) — dowód, że bramka działa.

**ADR:** ADR-0006 pkt 7 (testy wydajnościowe w bramce), ADR-0005 pkt 7 (budżety), ADR-0009 pkt 1 (job CI).
**Ryzyka / uwagi:** Pomiar w CI jest z natury niestabilny — trzy przebiegi i mediana to minimum; nie „naprawiaj” testu wydłużaniem timeoutu. Throttling jest obowiązkowy, inaczej test mierzy szybkość maszyny CI, a nie doświadczenie użytkownika.

