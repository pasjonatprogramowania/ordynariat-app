# E1 — Fundament backendu i model danych

- **Cel epiku:** dostarczyć działający backend PocketBase 0.40.5 w Dockerze: komplet kolekcji zgodnych z `docs/architecture/model-danych.md`, reguły dostępu rozdzielające pielgrzymki, przepływ logowania kodem OTP na e-mail oraz warstwę walidacji biznesowej zapisu.
- **Wartość dla użytkownika:** pielgrzym zakłada konto i zapisuje się na pielgrzymkę w kilka minut, bez hasła i bez resetu hasła; organizator widzi listę uczestników **tylko swojej** pielgrzymki i nie miesza danych między pielgrzymkami.
- **Zależne epiki:** nie wymaga żadnego epiku — jest pierwszy w kolejności. **Wymagają go:** E2 (klient API, typy, ekran OTP), E3 (reguły, log dostępu, zgody, przełącznik pielgrzymki), E5 (dane), E6 (testy integracyjne reguł, migracji i przepływu OTP), E7 (compose, CI, backup wolumenu), E8 (RODO: dostęp do danych, eksport, retencja). E4 wymaga E2, E9 nie wymaga niczego.
- **Definicja ukończenia epiku (DoD):**
  - [ ] `docker compose -f infra/docker/docker-compose.yml up -d api` na pustym wolumenie podnosi bazę i wykonuje wszystkie migracje bez błędów (dowód: logi startu z B-13).
  - [ ] Pełny przepływ OTP przechodzi end-to-end: żądanie kodu, wiadomość z kodem w treści, weryfikacja, token sesji (test integracyjny z B-07 i B-09).
  - [ ] Każda kolekcja ma test reguł dostępu, w tym **test negatywny** (użytkownik A nie widzi danych użytkownika B ani danych innej pielgrzymki) — dowód z B-06.
  - [ ] Seed tworzy pielgrzymkę demonstracyjną z pieśniami, modlitwami, planem i punktami mapy na podstawie `legacy/pielgrzym-vue/src/data/*.json`, wyłącznie z danymi fikcyjnymi (domena `example.com`).
  - [ ] Bramka jakości z `AGENTS.md` § 9 przechodzi: `npm run lint`, `npm run typecheck`, `npm run test`, `npm run build` (wklejony wynik).

## Podsumowanie zadań

| ID | Zadanie | Zależy od | Rozmiar | Pliki (główne) |
| --- | --- | --- | --- | --- |
| B-01 | Własny obraz Docker PocketBase 0.40.5 z weryfikacją SHA256 | — | M | `apps/api/Dockerfile`, `infra/docker/docker-compose.yml` |
| B-02 | Migracja kolekcji `users` i konfiguracja OTP | B-01 | M | `apps/api/migrations/1751000000_users.js`, `docs/architecture/auth-kontrakt.md` |
| B-03 | Migracje kolekcji domenowych: `pilgrimages`, `groups`, `participants` | B-02 | M | `apps/api/migrations/1751000100_domain.js` |
| B-04 | Migracje kolekcji treści: `songs`, `prayers`, `plan_days`, `events`, `map_points` | B-03 | M | `apps/api/migrations/1751000200_content.js` |
| B-05 | Migracje kolekcji użytkownika: `user_points`, `favorites`, `push_subscriptions`, `access_logs`, `email_messages` | B-03 | M | `apps/api/migrations/1751000300_userdata.js` |
| B-06 | Reguły dostępu dla wszystkich kolekcji i testy negatywne | B-02, B-03, B-04, B-05, B-07 | L | `apps/api/migrations/1751000400_access_rules.js`, `tests/integration/rules/access-rules.test.mjs` |
| B-07 | Hook samodzielnej rejestracji przy pierwszym żądaniu kodu | B-02 | M | `apps/api/hooks/onRecordRequestOTPRequest.pb.js` |
| B-08 | Limity wysyłki kodu per e-mail: 1 na 60 s i 5 na godzinę | B-05, B-07 | M | `apps/api/hooks/otpRateLimit.pb.js` |
| B-09 | Szablony e-mail, SMTP i brak kodu OTP w logach | B-01, B-02, B-07 | M | `apps/api/hooks/mailTemplates.pb.js`, `apps/api/hooks/templates/otp-pl.txt` |
| B-10 | Walidacje biznesowe zapisu uczestnika i ochrona roli | B-03, B-06 | L | `apps/api/hooks/participantsValidate.pb.js` |
| B-11 | Rejestr dostępu do danych osobowych | B-05, B-06 | M | `apps/api/hooks/accessLog.pb.js` |
| B-12 | Idempotentny seed pielgrzymki demonstracyjnej | B-03, B-04, B-05 | M | `apps/api/seed/seed.mjs` |
| B-13 | Test migracji na czystej bazie jako bramka merge | B-02, B-03, B-04, B-05 | M | `scripts/check-migrations.mjs`, `apps/api/migrations/expected-schema.json` |
| B-14 | Eksport danych do JSON | B-03, B-04, B-05 | S | `apps/api/seed/export.mjs` |

---

## B-01 — Własny obraz Docker PocketBase 0.40.5 z weryfikacją SHA256

**Cel:** powstaje jedyny, powtarzalny sposób uruchomienia API: obraz budowany z binarki PocketBase 0.40.5 pobranej po wersji i zweryfikowanej sumą SHA256, z wolumenem `/pb/pb_data`, healthcheckiem na `/api/health`, `TZ=UTC` i `GOMEMLIMIT` zgodnym z limitem pamięci kontenera.

**Kontekst:** PocketBase **nie ma oficjalnego obrazu Docker** — dokumentacja pokazuje wyłącznie przykładowy Dockerfile z `ARG PB_VERSION`, a obraz społecznościowy `ghcr.io/muchobien/pocketbase` używa innej ścieżki wolumenu (`/pb_data`, nie `/pb/pb_data`), co jest rozbieżnością #5 z `docs/adr/0011-pocketbase-0-40-ustalenia.md:22`. Rekomendacja jest jednoznaczna: własny obraz, weryfikacja sumy, `--http=0.0.0.0:8090`, wolumen `/pb/pb_data` (`docs/recon/04-backend-eval.md:167`, `docs/recon/04-backend-eval.md:185`, `docs/adr/0011-pocketbase-0-40-ustalenia.md:44-52`). Healthcheck ma dokładnie tę postać, którą wskazuje ADR-0011 § 8 (`docs/adr/0011-pocketbase-0-40-ustalenia.md:103-107`). Katalog `infra/docker/` jeszcze nie istnieje — dziś jest tam tylko `infra/caddy/.gitkeep` i `infra/scripts/.gitkeep`.

**Zależy od:** —

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/api/Dockerfile` | obraz wieloetapowy: pobranie binarki po `PB_VERSION`, weryfikacja `PB_SHA256`, `alpine` z przypiętym tagiem, `ENTRYPOINT` |
| utwórz | `apps/api/docker-entrypoint.sh` | `superuser upsert` (gdy podano dane), `migrate up`, `serve --http=0.0.0.0:8090 --encryptionEnv=PB_ENCRYPTION_KEY` |
| utwórz | `apps/api/.dockerignore` | wykluczenie `pb_data/`, `node_modules/`, `*.zip`, `tests/` z kontekstu budowania |
| utwórz | `apps/api/README.md` | opis obrazu, portu, wolumenów, healthchecka i tabeli reguł dostępu (uzupełniana w B-06) |
| utwórz | `infra/docker/docker-compose.yml` | usługa `api`: budowanie z `apps/api`, nazwany wolumen `pb_data`, `healthcheck`, `mem_limit`, sieć wewnętrzna |
| utwórz | `infra/docker/docker-compose.override.yml` | wyłącznie dev: publikacja portu `8090:8090` |
| zmień | `.env.example` | `PB_SHA256`, `PB_MEM_LIMIT`, `GOMEMLIMIT`, `APP_ENV` |

**Jak to zrobić (kroki):**
1. Ustal sumę SHA256 binarki 0.40.5 dla obu architektur. Na Windows (PowerShell), po pobraniu oficjalnego archiwum wydania:
   `Invoke-WebRequest "https://github.com/pocketbase/pocketbase/releases/download/v0.40.5/pocketbase_0.40.5_linux_amd64.zip" -OutFile "$env:TEMP\pb.zip"`
   `(Get-FileHash "$env:TEMP\pb.zip" -Algorithm SHA256).Hash.ToLower()`
   Wartość porównaj z sumą opublikowaną w notatkach wydania 0.40.5. **Nie wpisuj sumy „z pamięci”** — suma z release notes jest jedynym źródłem prawdy.
2. Utwórz `apps/api/Dockerfile`:
   `ARG PB_VERSION=0.40.5`, `ARG PB_SHA256=`, `ARG TARGETARCH=amd64` w etapie pobierania na bazie `alpine:3.21`; instaluj `ca-certificates`, `wget`, `unzip`, `tzdata`.
   Pobierz `https://github.com/pocketbase/pocketbase/releases/download/v${PB_VERSION}/pocketbase_${PB_VERSION}_linux_${TARGETARCH}.zip`, następnie wykonaj `echo "${PB_SHA256}  /tmp/pb.zip" | sha256sum -c -`. Build **musi** przerwać się z niezerowym kodem, gdy suma się nie zgadza.
   Etap docelowy: `alpine:3.21`, `apk add --no-cache ca-certificates tzdata wget`, katalog `/pb`, binarka jako `/pb/pocketbase`, `EXPOSE 8090`.
3. W `apps/api/docker-entrypoint.sh` (shebang `#!/bin/sh`, `set -e`) wykonaj po kolei:
   `if [ -n "$PB_ADMIN_EMAIL" ] && [ -n "$PB_ADMIN_PASSWORD" ]; then /pb/pocketbase superuser upsert "$PB_ADMIN_EMAIL" "$PB_ADMIN_PASSWORD"; fi`
   `/pb/pocketbase migrate up --dir=/pb/pb_data --migrationsDir=/pb/pb_migrations`
   `exec /pb/pocketbase serve --http=0.0.0.0:8090 --dir=/pb/pb_data --migrationsDir=/pb/pb_migrations --hooksDir=/pb/pb_hooks --encryptionEnv=PB_ENCRYPTION_KEY`
   Nadaj `chmod +x` w Dockerfile (`RUN chmod +x /pb/docker-entrypoint.sh`).
4. Utwórz `apps/api/.dockerignore` z wpisami: `pb_data`, `node_modules`, `*.zip`, `*.log`, `.env`, `.env.*`.
5. Utwórz `infra/docker/docker-compose.yml` z usługą `api`:
   `build: { context: ../../apps/api, args: { PB_VERSION: "${PB_VERSION}", PB_SHA256: "${PB_SHA256}" } }`,
   `environment: [TZ=UTC, APP_ENV=${APP_ENV:-development}, GOMEMLIMIT=${GOMEMLIMIT:-384MiB}, PB_ENCRYPTION_KEY=${PB_ENCRYPTION_KEY}, PB_ADMIN_EMAIL=${PB_ADMIN_EMAIL}, PB_ADMIN_PASSWORD=${PB_ADMIN_PASSWORD}]`,
   `volumes: [pb_data:/pb/pb_data, ../../apps/api/migrations:/pb/pb_migrations:ro, ../../apps/api/hooks:/pb/pb_hooks:ro]`,
   `mem_limit: ${PB_MEM_LIMIT:-512m}`, `restart: unless-stopped`,
   `healthcheck: { test: ["CMD", "wget", "-qO-", "http://127.0.0.1:8090/api/health"], interval: 10s, timeout: 3s, retries: 5, start_period: 20s }`.
   Nazwany wolumen `pb_data` deklaruj w sekcji `volumes:`. Port **nie** jest publikowany w pliku bazowym — tylko w override dla dev (produkcja: wyłącznie przez Caddy, zob. `docs/architecture/operacje.md:11-18`).
6. `GOMEMLIMIT` ustaw na ~75% limitu kontenera (`mem_limit: 512m` → `GOMEMLIMIT=384MiB`) i opisz tę zależność komentarzem w compose oraz w `apps/api/README.md`. Zmiana jednej wartości bez drugiej to błąd.
7. Uzupełnij `.env.example` o `PB_SHA256=` (z komentarzem „suma z release notes 0.40.5”), `PB_MEM_LIMIT=512m`, `GOMEMLIMIT=384MiB`, `APP_ENV=development`.
8. Zbuduj i podnieś: `docker compose -f infra/docker/docker-compose.yml build api`, następnie `docker compose -f infra/docker/docker-compose.yml up -d`.
9. Zweryfikuj stan: `docker compose -f infra/docker/docker-compose.yml ps` (stan `healthy`) oraz `docker compose -f infra/docker/docker-compose.yml exec api wget -qO- http://127.0.0.1:8090/api/health` → `{"code":200,"message":"API is healthy.","data":{}}`.

**Kontrakt / interfejsy:**
- Kontener API nasłuchuje na wewnętrznym porcie `8090`; endpoint `GET /api/health` zwraca `200`.
- Ścieżki w kontenerze: dane `/pb/pb_data`, migracje `/pb/pb_migrations`, hooki `/pb/pb_hooks`, binarka `/pb/pocketbase`.
- Zmienne środowiskowe kontraktu: `PB_VERSION`, `PB_SHA256`, `PB_ENCRYPTION_KEY`, `PB_MEM_LIMIT`, `GOMEMLIMIT`, `TZ=UTC`, `APP_ENV`, `PB_ADMIN_EMAIL`, `PB_ADMIN_PASSWORD` (te dwa ostatnie wyłącznie do pierwszego startu).
- Nazwa wolumenu: `pb_data`; w wolumenie leżą `data.db`, `data.db-wal`, `data.db-shm`, `storage/` i klucz podpisu tokenów (`docs/architecture/operacje.md:79-86`).
- Healthcheck kontenera: `wget -qO- http://127.0.0.1:8090/api/health` — używany też przez smoke test E7 i harness E6.
- Srebrna reguła dla kolejnych zadań: żadne polecenie w repo nie może używać tagu `latest` ani komendy `pocketbase backup` (nie istnieje w 0.40.5 — `docs/adr/0011-pocketbase-0-40-ustalenia.md:54-70`).

**Testy (obowiązkowe):**
- Test pozytywny (kontener): `docker compose -f infra/docker/docker-compose.yml up -d` → `docker compose -f infra/docker/docker-compose.yml ps --format "{{.Health}}"` zwraca `healthy` w ciągu 60 s.
- Test trwałości danych: utwórz rekord przez API (np. `POST /api/collections/pilgrimages/records` z tokenem superusera), wykonaj `docker compose -f infra/docker/docker-compose.yml restart api`, pobierz rekord ponownie — istnieje.
- **Test negatywny (weryfikacja sumy):** `docker build --build-arg PB_SHA256=0000000000000000000000000000000000000000000000000000000000000000 -t ordynariat-api:zla-suma apps/api` → build kończy się **niezerowym** kodem i komunikatem zawierającym `sha256sum: WARNING` lub `FAILED`. (Uruchom raz, zapisz wynik, nie zostawiaj nieudanego obrazu w CI.)
- **Test negatywny (brak `latest`):** `Select-String -Path .env.example,infra/docker/docker-compose.yml,apps/api/Dockerfile -Pattern ":latest"` → brak trafień.
- Test negatywny (wolumen): `docker volume inspect` dla wolumenu `pb_data` pokazuje `/pb/pb_data`; po `docker compose down` **bez** `-v` dane nadal istnieją.
- Komenda zbiorcza: `docker compose -f infra/docker/docker-compose.yml build api` → `exit 0`; `docker compose -f infra/docker/docker-compose.yml up -d --wait` → `exit 0`.

**Kryteria akceptacji:**
- [ ] `docker compose build api` kończy się sukcesem, a błędna suma SHA256 przerywa build z niezerowym kodem.
- [ ] `docker compose exec api wget -qO- http://127.0.0.1:8090/api/health` zwraca `200` i treść `API is healthy`.
- [ ] Po restarcie kontenera dane testowe nadal istnieją, a wolumen `pb_data` jest nazwany i wskazuje `/pb/pb_data`.
- [ ] W `.env.example` widnieje `PB_VERSION=0.40.5` i `PB_SHA256`; w repo nie ma ani jednego odwołania do `latest`.
- [ ] `GOMEMLIMIT` jest ustawiony i pozostaje w relacji ~75% do `PB_MEM_LIMIT` (opisanej w `apps/api/README.md`).

**Dowód wykonania (wymagany w PR):**
- `docker compose -f infra/docker/docker-compose.yml build api` → wklejone ostatnie 15 linii wyjścia (w tym linia z `sha256sum -c`).
- `docker compose -f infra/docker/docker-compose.yml exec api wget -qO- http://127.0.0.1:8090/api/health` → wklejona odpowiedź `200`.
- Build z błędnym `PB_SHA256` → wklejony komunikat błędu i kod wyjścia.
- `docker volume inspect` (fragment z `Mountpoint`) oraz `docker compose ps` ze stanem `healthy`.

**ADR:** ADR-0002 (PocketBase, wolumen, migracje w repo), ADR-0011 § 1, 2 i 8 (pin 0.40.5, własny obraz z weryfikacją SHA256, `GOMEMLIMIT`, healthcheck), ADR-0009 § 4 i 5 (obrazy z pinem, sekrety wyłącznie ze środowiska), ADR-0010 (wolumen objęty backupem).
**Ryzyka / uwagi:** Własny obraz oznacza, że aktualizacje bezpieczeństwa PocketBase zależą od nas (ADR-0011, konsekwencje negatywne) — aktualizacja wersji to osobne zadanie z testem OTP jako bramką. Sumę `PB_SHA256` trzeba zaktualizować przy każdej zmianie `PB_VERSION`; build bez tej zmiany ma **failować**, nie „przechodzić z ostrzeżeniem”. Nie publikuj portu `8090` na produkcji i nigdy nie używaj `docker compose down -v` na wolumenie produkcyjnym (`docs/architecture/operacje.md:213`).
**Rozmiar:** M

---

## B-02 — Migracja kolekcji `users` i konfiguracja OTP

**Cel:** kolekcja `users` powstaje z polami z modelu danych i z **wyłączonym logowaniem hasłem**, włączonym OTP (kod 6-cyfrowy, ważny 900 s), tokenem sesji 30 dni, otwartą rejestracją i włączonym limiterem żądań dla endpointów OTP.

**Kontekst:** To jest sedno wymagania „zero haseł” z `docs/adr/0003-auth-email-otp.md` — `passwordAuth.enabled = false`, `otp.enabled = true`, `otp.duration = 900`, `otp.length = 6`, `authToken.duration = 2592000`, `createRule = ""` (`docs/architecture/model-danych.md:51-74`). Wartości domyślne 0.40.5 są inne i **nie spełniają** wymagań: `OTP.Duration` domyślnie 180 s, `OTP.Length` domyślnie 8, `AuthToken.Duration` domyślnie 432000 s (5 dni), `PasswordAuth.Enabled` domyślnie `true` (`docs/recon/04-backend-eval.md:96-97`, źródło S6). Limiter żądań jest **domyślnie wyłączony** i kluczuje po adresie IP (`docs/recon/04-backend-eval.md:93`), dlatego musi zostać włączony jawnie, ale z progiem hojnym — pielgrzymi dzielą jedno WiFi (`docs/architecture/operacje.md:216`).

**Zależy od:** B-01

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/api/migrations/1751000000_users.js` | kolekcja `users` (pola z 3.1) + konfiguracja `passwordAuth`, `otp`, `authToken`, `createRule` |
| utwórz | `apps/api/hooks/settings.pb.js` | `onBootstrap`: włączenie limitera żądań i reguły `*:requestOTP` / `*:authWithOTP` z `PB_RATE_OTP_PER_HOUR` |
| utwórz | `docs/architecture/auth-kontrakt.md` | zweryfikowany kontrakt uwierzytelniania: pola, TTL, endpointy, limity, zachowanie przy wielu kodach |
| zmień | `.env.example` | `PB_RATE_OTP_PER_HOUR=40` z komentarzem o wspólnym WiFi |

**Jak to zrobić (kroki):**
1. Utwórz plik migracji o nazwie `1751000000_users.js` (format PocketBase: `<timestamp>_<opis>.js`; kolejność zastosowania wynika z prefiksu, więc każda następna migracja musi mieć **większy** prefiks). Sprawdź, że kolejność jest widoczna: `docker compose -f infra/docker/docker-compose.yml exec api /pb/pocketbase migrate history`.
2. W `migrate((app) => { ... })` utwórz kolekcję przez `new Collection({ type: "auth", name: "users", ... })` i zapisz ją przez `app.save(collection)`. Pola własne: `name` (text), `phone` (text), `role` (select, wartości `user`/`admin`, `maxSelect: 1`, `required: true`), `consent_marketing` (bool, domyślnie `false`), `last_login_at` (date). Pole `active_pilgrimage` **nie powstaje tutaj** — dodaje je B-03 w osobnej migracji (najpierw musi istnieć kolekcja `pilgrimages`).
3. Ustaw opcje auth na kolekcji:
   `passwordAuth: { enabled: false, identityFields: ["email"] }`,
   `otp: { enabled: true, duration: 900, length: 6 }`,
   `authToken: { duration: 2592000 }`,
   `createRule: ""` (otwarta rejestracja), `listRule: null`, `viewRule: null`, `updateRule: null`, `deleteRule: null`.
   Reguły `null` są **świadome**: pełny zestaw reguł wszystkich kolekcji powstaje w jednym miejscu — w B-06. Nie otwieraj ich tutaj.
4. W `apps/api/hooks/settings.pb.js` zarejestruj `onBootstrap((e) => { ... })`, który czyta aktualne ustawienia przez `$app.settings()`, ustawia `rateLimits.enabled = true` i dokłada (albo aktualizuje) dwie reguły: `{ label: "*:requestOTP", maxRequests: N, duration: 3600 }` oraz `{ label: "*:authWithOTP", maxRequests: N, duration: 3600 }`, gdzie `N` to `Number($os.getenv("PB_RATE_OTP_PER_HOUR") || 40)`. Zapisuj ustawienia tylko wtedy, gdy wartość faktycznie się różni (idempotencja — hook działa przy **każdym** starcie kontenera).
5. **Weryfikacja składni (obowiązkowa, przed uznaniem zadania za skończone):** dodaj tymczasowy log wypisujący `typeof $app.settings().rateLimits` przy pierwszym starcie, uruchom kontener i sprawdź w `docker compose logs api`, że pole jest obiektem i że zapis przeszedł. Jeżeli w 0.40.5 pole `rateLimits` nie jest zapisywalne z hooka, zastosuj wariant B: skrypt `apps/api/seed/configure.mjs` wywoływany z `docker-entrypoint.sh` po migracjach, który wysyła `PATCH /api/settings` z tokenem superusera i tymi samymi wartościami. **Wybrany wariant, jego wynik i dokładna komenda weryfikacji trafiają do `docs/architecture/auth-kontrakt.md` § RateLimits.** Wariant nie może pozostać nierozstrzygnięty.
6. Próg: startujemy od `40 żądań/godzinę/IP` (dwa razy więcej niż orientacyjne 20 z `docs/adr/0003-auth-email-otp.md:84`), bo grupa 40 osób na jednym WiFi w parafii to normalny scenariusz. Realną ochroną przed spamem są limity **per e-mail** z B-08. Zmiana progu w dół to decyzja, nie „poprawka” — opisz ją w `auth-kontrakt.md`.
7. Utwórz `docs/architecture/auth-kontrakt.md` z tabelami: (a) pola `users`, (b) ustawienia auth z wartościami i uzasadnieniem, (c) endpointy `POST /api/collections/users/request-otp` i `POST /api/collections/users/auth-with-otp` z kształtem żądania i odpowiedzi, (d) limity (per e-mail: B-08, per IP: ten task, 5 prób/180 s: wbudowane i niekonfigurowalne — `docs/recon/04-backend-eval.md:21`), (e) zachowanie przy 10 świeżych kodach (`docs/architecture/model-danych.md:298-309`).
8. Uruchom migrację i sprawdź stan: `docker compose -f infra/docker/docker-compose.yml up -d --force-recreate api`, następnie `docker compose -f infra/docker/docker-compose.yml exec api /pb/pocketbase migrate history`.

**Kontrakt / interfejsy:**
- `users` (typ `auth`): `email` (identity, unikalny), `name`, `phone`, `role` (`user`|`admin`, required, bez wartości domyślnej ustawianej po stronie bazy — domyślną rolę nadaje hook z B-07), `consent_marketing` (bool, `false`), `last_login_at` (date).
- Ustawienia auth obowiązujące w całym projekcie: `passwordAuth.enabled=false`, `otp.enabled=true`, `otp.duration=900`, `otp.length=6`, `authToken.duration=2592000`, `createRule=""`.
- `request-otp` zwraca `200` z ciałem `{ "otpId": "<id>" }` i **nigdy** nie zwraca kodu (`docs/adr/0010-lokalizacja-bezpieczenstwo-danych.md:74`).
- `auth-with-otp` przyjmuje `{ "otpId": "<id>", "password": "<6 cyfr>" }` i zwraca `{ "token": "...", "record": { ... } }` (`docs/recon/04-backend-eval.md:21`).
- Zmienna `PB_RATE_OTP_PER_HOUR` (domyślnie `40`) steruje progiem limitera IP; zmiana w środowisku nie wymaga przebudowy obrazu.
- E2 (F-07, F-08) i E3 (E3-02) używają wyłącznie tych dwóch endpointów i tego kształtu odpowiedzi — żadnego własnego logowania.

**Testy (obowiązkowe):**
- `tests/integration/users-config.test.mjs`: (a) `GET /api/collections/users` z tokenem superusera zwraca pola `role`, `consent_marketing`, `last_login_at` i **nie** zwraca `active_pilgrimage` (dodaje je B-03); (b) `options.otp.duration === 900`, `options.otp.length === 6`, `options.authToken.duration === 2592000`, `options.passwordAuth.enabled === false`.
- Test pozytywny przepływu: `POST /api/collections/users/request-otp` z nowym adresem → status `200` i niepuste `otpId`.
- **Test negatywny (zero haseł):** `POST /api/collections/users/auth-with-password` z dowolnym ciałem → odpowiedź **nie** zawiera pola `token` (oczekiwane `400` albo `404`); brak odpowiedzi `200` to warunek przejścia.
- **Test negatywny (brak wycieku kodu):** odpowiedź `request-otp` nie zawiera 6-cyfrowego kodu ani informacji, czy konto istnieje.
- Limiter: przy `PB_RATE_OTP_PER_HOUR=2` trzecie żądanie z tego samego IP w ciągu godziny zwraca `429`. Uruchom kontener testowy z tą wartością (dowód, że limiter jest faktycznie włączony), a potem wróć do `40`.
- Komenda: `node --test tests/integration/users-config.test.mjs`.

**Kryteria akceptacji:**
- [ ] `migrate history` pokazuje migrację `1751000000_users` jako zastosowaną.
- [ ] `passwordAuth.enabled` ma wartość `false`, a próba logowania hasłem nie zwraca tokenu.
- [ ] `otp.duration = 900`, `otp.length = 6`, `authToken.duration = 2592000` — potwierdzone odczytem z API, nie tylko z pliku migracji.
- [ ] Limiter żądań jest włączony i przetestowany negatywnie (429), a wybrany wariant konfiguracji jest opisany w `docs/architecture/auth-kontrakt.md`.
- [ ] `docs/architecture/auth-kontrakt.md` zawiera wszystkie pięć sekcji z kroku 7 i nie zawiera znaczników odroczenia (odroczenie opisujemy issue, nie komentarzem w kodzie — `AGENTS.md` § 2.4).

**Dowód wykonania (wymagany w PR):**
- `docker compose exec api /pb/pocketbase migrate history` → wklejony wiersz z migracją `users`.
- `node --test tests/integration/users-config.test.mjs` → wklejony wynik (liczba testów, w tym testy negatywne).
- Wklejony fragment `auth-kontrakt.md` z sekcją RateLimits (wybrany wariant + komenda weryfikacji).
- `Invoke-RestMethod -Method Post -Uri http://localhost:8090/api/collections/users/auth-with-password -ContentType "application/json" -Body '{"identity":"a@example.com","password":"x"}'` → wklejony błąd (bez tokenu).

**ADR:** ADR-0003 § 1, 2, 5, 7 (wbudowane OTP bez haseł, 15 minut, limity, brak haseł w systemie), ADR-0011 § 1 i 4 (pin wersji, limiter per IP włączony i hojny), ADR-0010 § 9 (kod nigdy w odpowiedzi API).
**Ryzyka / uwagi:** Wartości domyślne PocketBase (180 s, 8 cyfr, 5 dni, hasła włączone) łamią ADR-0003 — jeśli test z kroku 1 nie sprawdza tych czterech wartości, regresja przejdzie niezauważona. Limiter kluczuje po IP, więc **nie** chroni przed spamowaniem z wielu adresów i **karze** wszystkich w jednej sieci NAT — nie podnoś go do wartości restrykcyjnej; ochronę per e-mail realizuje B-08. Panel `/_/` pozostaje jedynym miejscem z hasłem (konto techniczne, `docs/adr/0011-pocketbase-0-40-ustalenia.md:96-102`).
**Rozmiar:** M

---

## B-03 — Migracje kolekcji domenowych: `pilgrimages`, `groups`, `participants`

**Cel:** powstają trzy kolekcje rdzenia modelu (pielgrzymki, grupy, zapisy uczestników) z polami, typami, indeksami i polami zgód RODO dokładnie według `docs/architecture/model-danych.md` rozdz. 3.2–3.4, a relacja `users.active_pilgrimage` dochodzi osobną migracją.

**Kontekst:** `participants` jest jedyną kolekcją, w której leżą dane osobowe zwykłe i dane szczególnej kategorii (zdrowie) — pola zgód (`consent_processing`, `consent_health`, `consent_image`, `consent_version`, `consent_at`, `consent_ip_hash`) są wymogiem ADR-0010 § 3 (`docs/adr/0010-lokalizacja-bezpieczenstwo-danych.md:49`) i są rejestrowane razem z **wersją treści** klauzuli oraz **skrótem** IP, nie pełnym adresem (`docs/architecture/rodo.md:54-63`). Pole `pilgrimage` jest fundamentem wielodostępności (`docs/architecture/model-danych.md:13`) i musi być wymagane oraz zaindeksowane — bez indeksu lista uczestników skanuje całą tabelę, a bez pola nie da się rozdzielić pielgrzymek. Relacja `users.active_pilgrimage` nie może powstać w migracji z B-02, bo kolekcja `pilgrimages` jeszcze nie istnieje.

**Zależy od:** B-02

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/api/migrations/1751000100_domain.js` | kolekcje `pilgrimages`, `groups`, `participants` z polami i indeksami |
| utwórz | `apps/api/migrations/1751000101_users_active_pilgrimage.js` | pole `users.active_pilgrimage` (relacja do `pilgrimages`) |
| zmień | `apps/api/README.md` | tabela kolekcji domenowych: pola, indeksy, relacje |

**Jak to zrobić (kroki):**
1. Utwórz `apps/api/migrations/1751000100_domain.js`. Kolejność tworzenia: najpierw `pilgrimages`, potem `groups` (relacja do pielgrzymki), na końcu `participants` (relacje do pielgrzymki, grup i użytkowników).
2. `pilgrimages` — pola dokładnie z `docs/architecture/model-danych.md:80-99`: `name` (text, required), `slug` (text, required, unikalny), `edition` (number, required), `start_date` i `end_date` (date, required), `description` (editor), `hero_image` (file, `maxSelect: 1`), `status` (select: `draft`/`published`/`archived`, required), `enrollment_open` (bool, required), `enrollment_opens_at` i `enrollment_closes_at` (date), `capacity` (number), `contact_name`/`contact_phone`/`contact_email`, `privacy_policy_url` (url), `collect_pesel` (bool, required, domyślnie `false`), `retention_months` (number, required, domyślnie `12`), `ical_token` (text, **unikalny**, opcjonalne, **min. 32 znaki** — token publicznego feedu ICS dla zadania `C-01`; kalendarze w telefonach nie obsługują OTP, więc dostęp do feedu jest po tokenie, `docs/architecture/model-danych.md:100`).
   Indeksy: `CREATE UNIQUE INDEX idx_pilgrimages_slug ON pilgrimages (slug)`, `CREATE INDEX idx_pilgrimages_status ON pilgrimages (status)` i `CREATE UNIQUE INDEX idx_pilgrimages_ical_token ON pilgrimages (ical_token)` (wiele rekordów z pustym tokenem jest dozwolone — pole jest opcjonalne).
3. `groups` — `docs/architecture/model-danych.md:106-114`: `pilgrimage` (relation, required, `maxSelect: 1`, `cascadeDelete: true`), `name` (text, required), `leader_name`, `leader_phone`, `color` (text), `capacity` (number), `sort_order` (number).
   Indeks: `CREATE INDEX idx_groups_pilgrimage ON groups (pilgrimage)`.
4. `participants` — `docs/architecture/model-danych.md:118-146`. Pola osobowe: `first_name`, `last_name`, `email` (email, required), `phone` (required), `birth_date`, `pesel` (text, **domyślnie puste**), `address`, `shirt_size` (select `XS`…`XXXL`), `health_notes`, `emergency_contact_name`, `emergency_contact_phone`, `notes` (notatki organizatora).
   Relacje: `pilgrimage` (**required**), `user` (opcjonalna — pusta dla zapisu „papierowego”), `group` (opcjonalna).
   Pola zgód: `consent_processing` (bool), `consent_health` (bool), `consent_image` (bool), `consent_version` (text), `consent_at` (date), `consent_ip_hash` (text).
   `status` (select: `pending`/`confirmed`/`waitlist`/`cancelled`, required, domyślnie `pending`).
   Indeksy: `idx_participants_pilgrimage` (pilgrimage), `idx_participants_user` (user), `idx_participants_status` (status) oraz `idx_participants_pilgrimage_user` (pilgrimage, user) — ostatni obsługuje regułę unikalności z B-10.
5. Utwórz `apps/api/migrations/1751000101_users_active_pilgrimage.js`: `migrate` pobiera kolekcję `users` przez `app.findCollectionByNameOrId("users")`, dokłada pole `active_pilgrimage` (relation → `pilgrimages`, `maxSelect: 1`, nie wymagane) i zapisuje. `down` usuwa to pole. **Nie** dodawaj tego pola do migracji z B-02 — kolejność ma znaczenie.
6. Ustaw w obu migracjach reguły dostępu na `null` (tylko superuser). To jest świadome: cały zestaw reguł powstaje w jednym pliku w B-06, żeby dał się przejrzeć i przetestować w jednym miejscu.
7. Zastosuj migracje: `docker compose -f infra/docker/docker-compose.yml up -d --force-recreate api` i sprawdź `docker compose exec api /pb/pocketbase migrate history`.
8. Uzupełnij `apps/api/README.md` o tabelę trzech kolekcji: pole, typ, wymagane, indeks. Tabela musi być zgodna z `docs/architecture/model-danych.md` — jeśli się rozjedzie, popraw migrację, nie dokument.

**Kontrakt / interfejsy:**
- Nazwy kolekcji: `pilgrimages`, `groups`, `participants` (snake_case, liczba mnoga — `docs/architecture/model-danych.md:11-12`).
- Identyfikatory: 15-znakowe ID PocketBase; **nie** wprowadzamy własnych kluczy liczbowych ani UUID (`docs/architecture/model-danych.md:15-16`).
- `pilgrimages.slug` jest unikalny w skali systemu i służy do adresów; `songs.slug` oraz `prayers.slug` (B-04) są unikalne **w obrębie pielgrzymki**.
- `participants.pilgrimage` jest wymagane — zapis bez pielgrzymki nie może powstać.
- `participants.user` puste oznacza zapis prowadzony przez organizatora (bez konta).
- `users.active_pilgrimage` to wyłącznie kontekst startowy UI — relacje użytkownik↔pielgrzymka wynikają z `participants`, nie z listy w rekordzie użytkownika (`docs/architecture/model-danych.md:75-76`).
- Indeksy są częścią kontraktu: B-13 sprawdza ich obecność, a B-06 opiera na nich reguły.

**Testy (obowiązkowe):**
- `ical_token`: **test negatywny** — `POST /api/collections/pilgrimages/records` z `ical_token` krótszym niż 32 znaki → `400`; drugi **test negatywny** — dwa rekordy z tym samym niepustym `ical_token` → `400` (naruszenie indeksu unikalnego).
- `tests/integration/domain-collections.test.mjs`: (a) każda z trzech kolekcji istnieje i ma wszystkie pola z modelu (porównanie listy nazw pól); (b) typy pól są zgodne (`select` ma poprawne wartości, `relation` wskazuje właściwą kolekcję); (c) `participants.pilgrimage.required === true`.
- Indeksy: `GET /api/collections/participants` zwraca w `indexes` wpisy dla `pilgrimage`, `user` i `status`.
- Relacja w osobnej migracji: `GET /api/collections/users` zwraca pole `active_pilgrimage`, a `migrate history` pokazuje `1751000101_users_active_pilgrimage` **po** `1751000100_domain`.
- **Test negatywny (brak pielgrzymki):** `POST /api/collections/participants/records` z tokenem superusera, bez pola `pilgrimage` → `400` i komunikat walidacji; rekord nie powstaje.
- **Test negatywny (duplikat slug):** druga pielgrzymka z tym samym `slug` → `400` z naruszeniem indeksu unikalnego.
- **Test negatywny (kolejność migracji):** `down` migracji `1751000101` usuwa pole `active_pilgrimage`, a ponowne `up` je przywraca.
- Komenda: `node --test tests/integration/domain-collections.test.mjs`.

**Kryteria akceptacji:**
- [ ] Trzy kolekcje istnieją z kompletem pól z rozdz. 3.2–3.4 (żadne pole nie zostało pominięte ani „uproszczone”).
- [ ] `participants.pilgrimage` jest wymagane, a rekord bez niego jest odrzucany przez API.
- [ ] Wszystkie cztery indeksy z kroku 4 są widoczne w definicji kolekcji.
- [ ] `users.active_pilgrimage` powstaje w osobnej migracji i przechodzi `down`/`up` bez błędu.
- [ ] `pilgrimages.ical_token` istnieje, jest unikalny i odrzuca wartość krótszą niż 32 znaki (test negatywny) — zadanie `C-01` ma na czym oprzeć feed ICS.
- [ ] Reguły dostępu wszystkich trzech kolekcji mają wartość `null` (zamknięte) i są jawnie otwierane dopiero w B-06.

**Dowód wykonania (wymagany w PR):**
- `docker compose exec api /pb/pocketbase migrate history` → wklejone trzy wiersze migracji w kolejności.
- `node --test tests/integration/domain-collections.test.mjs` → wklejony wynik.
- Wklejony fragment odpowiedzi `GET /api/collections/participants` z sekcją `indexes` i listą pól.
- Wklejony komunikat `400` z testu negatywnego (brak `pilgrimage`).
- Wklejony fragment `GET /api/collections/pilgrimages` z polem `ical_token` i indeksem unikalnym `idx_pilgrimages_ical_token`.

**ADR:** ADR-0002 § 3 (schema wyłącznie plikami migracji), ADR-0010 § 2, 3 i 11 (minimalizacja, zgody z wersją i skrótem IP, aktualizacja RCP w tym samym PR), ADR-0003 (konto użytkownika jako relacja, nie lista).
**Ryzyka / uwagi:** Dodanie pola z danymi osobowymi wymaga jednoczesnej aktualizacji `docs/architecture/rodo.md` w tym samym Pull Requeście (`docs/architecture/rodo.md:3-6`) — jeśli pole nie jest tam opisane, zadanie nie jest skończone. `participants` używa soft delete (status `cancelled`) — nie dodawaj tu kaskadowego usuwania z `users`: usunięcie konta to operacja z E8. Model **nie** zawiera relacji przypisania organizatora do pielgrzymki, więc „swoje pielgrzymki” z `model-danych.md:31` nie da się wyrazić regułą — zob. Ryzyka w B-06.
**Rozmiar:** M

---

## B-04 — Migracje kolekcji treści: `songs`, `prayers`, `plan_days`, `events`, `map_points`

**Cel:** powstaje pięć kolekcji treści (śpiewnik, modlitwy, dni planu, wydarzenia, punkty mapy) z polami z rozdz. 3.5–3.9, z `lines` jako JSON, z `events.type` jako select i **bez** słownika chwytów w bazie.

**Kontekst:** Prototyp trzymał te dane w bundlu jako cztery pliki JSON bez `pilgrimageId` i bez dat ISO (`docs/recon/01-frontend-audit.md:95-99`, dług techniczny poz. 5 w `docs/recon/01-frontend-audit.md:158`). Słownik chwytów `chords.json` jest danymi wejściowymi biblioteki `svguitar` (format `fingers`/`barres`) i **nie jest danymi domenowymi** — zostaje w bundlu klienta (`docs/recon/01-frontend-audit.md:159`, `docs/architecture/model-danych.md:173-176`). Pole `type` w wydarzeniach **nie istnieje w prototypie** — to luka wykryta w mockupach (`docs/architecture/model-danych.md:225-226`). `events` ma zdenormalizowane pole `pilgrimage` obok relacji do dnia — świadomie, żeby reguły dostępu były proste i nie wymagały przechodzenia przez relację (`docs/architecture/model-danych.md:206`).

**Zależy od:** B-03

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/api/migrations/1751000200_content.js` | kolekcje `songs`, `prayers`, `plan_days`, `events`, `map_points` |
| zmień | `apps/api/README.md` | tabela kolekcji treści, w tym jawna adnotacja „`chords.json` nie trafia do bazy” |

**Jak to zrobić (kroki):**
1. Utwórz `apps/api/migrations/1751000200_content.js`. Kolejność: `songs`, `prayers`, `plan_days`, `events` (wymaga `plan_days` i `groups`), `map_points`.
2. `songs` (`docs/architecture/model-danych.md:161-171`): `pilgrimage` (relation, required), `slug` (text, required), `title` (text, required), `author` (text), `category` (text), `tags` (json, `maxSize` 20000), `lines` (json, required), `sort_order` (number), `is_published` (bool, required, domyślnie `true`).
   Indeks: `CREATE UNIQUE INDEX idx_songs_pilgrimage_slug ON songs (pilgrimage, slug)`.
   Kształt `lines` jest kontraktem: tablica obiektów `{ "text": string, "chords": string }`, gdzie `chords` to symbole rozdzielone spacją (np. `"D G D"`). Zapisz ten kształt w `apps/api/README.md` — używają go E2 (F-16) i seed (B-12).
3. `prayers` (`docs/architecture/model-danych.md:178-189`): `pilgrimage` (required), `slug` (required), `title` (required), `category`, `subtitle` (dawne `sub` z prototypu), `body` (editor, required), `sort_order`, `is_published` (required).
   Indeks: `CREATE UNIQUE INDEX idx_prayers_pilgrimage_slug ON prayers (pilgrimage, slug)`.
4. `plan_days` (`docs/architecture/model-danych.md:191-200`): `pilgrimage` (required), `date` (date, required — **realna data ISO**, nie etykieta „Dzień 1: 15 sierpnia”), `day_number` (number, required), `title`, `route`, `is_published` (required).
   Indeks: `CREATE UNIQUE INDEX idx_plan_days_pilgrimage_number ON plan_days (pilgrimage, day_number)`.
5. `events` (`docs/architecture/model-danych.md:202-226`): `pilgrimage` (required), `day` (relation → `plan_days`, required), `slug` (required), `title` (required), `type` (select: `departure`/`mass`/`meal`/`rest`/`prayer`/`transport`/`other`, required), `starts_at` (date, required), `ends_at` (date), `place_name`, `address`, `lat` (number), `lng` (number), `description` (text), `tips` (json), `groups` (relation multi → `groups`, `maxSelect: 12`), `contact_name`, `contact_role`, `contact_phone`, `sort_order`.
   Indeksy: `idx_events_pilgrimage_slug` unikalny (pilgrimage, slug), `idx_events_day` (day), `idx_events_starts_at` (starts_at).
6. `map_points` (`docs/architecture/model-danych.md:228-239`): `pilgrimage` (required), `name` (required), `description`, `lat` (number, required), `lng` (number, required), `category`, `distance_km` (number — **liczba**, nie „2,4 km”), `is_published` (required).
   Indeks: `idx_map_points_pilgrimage` (pilgrimage).
7. **Nie twórz** żadnej kolekcji dla chwytów. `chords.json` pozostaje w bundlu klienta; jeśli ktoś zaproponuje kolekcję `chords`, odsyła do `docs/recon/01-frontend-audit.md:159` i `docs/architecture/model-danych.md:173-176`.
8. Wszystkie reguły dostępu ustaw na `null` (zamknięte) — otwiera je B-06.
9. Zastosuj migrację (`docker compose -f infra/docker/docker-compose.yml up -d --force-recreate api`) i sprawdź `migrate history`.
10. Uzupełnij `apps/api/README.md` o kształt `lines`, listę wartości `events.type` i adnotację o `chords.json`.

**Kontrakt / interfejsy:**
- `songs.lines`: `Array<{ text: string; chords: string }>` — zapisywane jako JSON w bazie, bez relacyjnej normalizacji (świadoma decyzja, `docs/architecture/model-danych.md:173-176`).
- `events.type` — zamknięty zbiór siedmiu wartości: `departure`, `mass`, `meal`, `rest`, `prayer`, `transport`, `other`. Dodanie wartości to zmiana modelu (nowy ADR), nie „drobna poprawka”.
- `plan_days.date` i `events.starts_at`/`ends_at` to znaczniki UTC (kontener ma `TZ=UTC`, `docs/architecture/model-danych.md:17-18`).
- `prayers.body` jest renderowane przez klienta jako tekst, **nie** HTML — zakaz `v-html` (AGENTS.md § 5, `docs/architecture/model-danych.md:187`).
- Kolekcje są per pielgrzymka: każde zapytanie klienta musi filtrować po `pilgrimage`.
- Nazwy kolekcji: `plan_days` (nie `days`) — to jest nazwa z modelu danych i obowiązuje w migracjach, regułach, seedzie i kliencie.

**Testy (obowiązkowe):**
- `tests/integration/content-collections.test.mjs`: (a) pięć kolekcji istnieje z kompletem pól z rozdz. 3.5–3.9; (b) `events.type` ma dokładnie siedem wartości i są to wartości z modelu; (c) `songs.lines` i `map_points.distance_km` mają typy `json` i `number`; (d) indeksy unikalne istnieją (`songs`, `prayers`, `plan_days`, `events`).
- Test pozytywny zapisu: `POST /api/collections/songs/records` z `lines: [{"text":"...","chords":"D G"}]` → `200` i odczyt zwraca identyczną strukturę JSON.
- **Test negatywny (brak chwytów w bazie):** `GET /api/collections` nie zawiera kolekcji o nazwie `chords`; test failuje, jeśli taka kolekcja istnieje.
- **Test negatywny (nieznany typ wydarzenia):** `POST /api/collections/events/records` z `type: "koncert"` → `400`.
- **Test negatywny (duplikat sluga w obrębie pielgrzymki):** druga pieśń z tym samym `slug` i tą samą pielgrzymką → `400`; ten sam `slug` w **innej** pielgrzymce → `200` (dowód, że unikalność jest złożona).
- Komenda: `node --test tests/integration/content-collections.test.mjs`.

**Kryteria akceptacji:**
- [ ] Pięć kolekcji istnieje z kompletem pól; żadne pole z rozdz. 3.5–3.9 nie zostało pominięte.
- [ ] `lines` jest JSON-em o udokumentowanym kształcie, a `distance_km` liczbą (test: `typeof` w JSON odpowiedzi to `number`).
- [ ] W bazie nie ma kolekcji chwytów; `chords.json` pozostaje w bundlu klienta.
- [ ] `events.type` odrzuca wartość spoza siedmiu dozwolonych.
- [ ] Unikalność `(pilgrimage, slug)` działa w obrębie pielgrzymki i nie blokuje tego samego sluga w innej pielgrzymce.

**Dowód wykonania (wymagany w PR):**
- `node --test tests/integration/content-collections.test.mjs` → wklejony wynik.
- `docker compose exec api /pb/pocketbase migrate history` → wklejony wiersz `1751000200_content`.
- Wklejony fragment odpowiedzi `GET /api/collections/songs` z definicją pola `lines` i indeksem unikalnym.
- Wklejony komunikat `400` z testu negatywnego (nieznany `type`).

**ADR:** ADR-0002 § 3 (schema z migracji), ADR-0010 § 1 (zakaz danych osobowych w repo — dotyczy też treści seeda), ADR-0005 (treści trafiają do cache offline — wymaga stabilnych `slug`).
**Ryzyka / uwagi:** `lines` jako JSON nie da się filtrować w bazie — jeśli kiedykolwiek zajdzie potrzeba wyszukiwania po wersach, wymaga to nowego ADR-a i kolekcji `song_lines` (`docs/architecture/model-danych.md:373-375`). `body` modlitwy jest polem `editor`: klient **musi** renderować je jako tekst (E2 F-14), a nie przez `v-html` — błąd tutaj to stored XSS. Nie zmieniaj nazwy `plan_days` na `days` „dla wygody”: nazwa jest kontraktem z E2 i E3.
**Rozmiar:** M

---

## B-05 — Migracje kolekcji użytkownika: `user_points`, `favorites`, `push_subscriptions`, `access_logs`, `email_messages`

**Cel:** powstaje pięć kolekcji: prywatne punkty mapy, polimorficzne ulubione, subskrypcje powiadomień push, rejestr dostępu do danych osobowych oraz kolejka i historia wysyłki e-maili — z indeksami i jawnym zakazem zapisywania kodów OTP.

**Kontekst:** W prototypie punkty i ulubione żyły w `localStorage` pod kluczami `pielgrzym:points` i `pielgrzym:favs` i ginęły przy czyszczeniu danych (`docs/recon/01-frontend-audit.md:109-118`, `docs/architecture/model-danych.md:252-253`). `favorites` jest **jedną** kolekcją polimorficzną zamiast trzech kolekcji per typ — kosztem jest brak więzu klucza obcego, więc integralność pilnuje walidacja w B-10 (`docs/architecture/model-danych.md:264-266`). `access_logs` realizuje obowiązek rejestrowania dostępu z ADR-0010 § 6 (`docs/adr/0010-lokalizacja-bezpieczenstwo-danych.md:58-62`) i wiersz 7 rejestru czynności przetwarzania (`docs/architecture/rodo.md:32`). Kody OTP **nigdy** nie trafiają do `email_messages` — trzyma je wbudowana kolekcja systemowa `_otps` (`docs/architecture/model-danych.md:292-296`).

**Zależy od:** B-03

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/api/migrations/1751000300_userdata.js` | kolekcje `user_points`, `favorites`, `access_logs`, `email_messages` |
| zmień | `apps/api/README.md` | tabela kolekcji użytkownika + adnotacja „kody OTP nie są tu zapisywane” |

**Jak to zrobić (kroki):**
1. Utwórz `apps/api/migrations/1751000300_userdata.js` z pięcioma kolekcjami.
2. `user_points` (`docs/architecture/model-danych.md:241-250`): `user` (relation → `users`, required), `pilgrimage` (relation → `pilgrimages`, required), `name` (text, required), `lat` (number, required), `lng` (number, required), `note` (text).
   Indeks: `CREATE INDEX idx_user_points_user ON user_points (user)`.
3. `favorites` (`docs/architecture/model-danych.md:255-266`): `user` (required), `pilgrimage` (required), `item_type` (select: `song`/`prayer`, required), `item_id` (text, required).
   Indeks: `CREATE UNIQUE INDEX idx_favorites_unique ON favorites (user, pilgrimage, item_type, item_id)` — jeden użytkownik nie może dodać tego samego elementu dwa razy.
4. `access_logs` (`docs/architecture/model-danych.md:268-278`): `user` (relation → `users`), `pilgrimage` (relation → `pilgrimages`), `action` (select: `list_participants`/`view_participant`/`export_participants`/`delete_data`, required), `record_count` (number).
   Indeksy: `idx_access_logs_created` (created), `idx_access_logs_pilgrimage` (pilgrimage) — pierwszy obsługuje retencję 12 miesięcy, drugi raportowanie.
   Pole `created` jest prowadzone automatycznie przez PocketBase — nie dodawaj własnego znacznika czasu.
5. `email_messages` (`docs/architecture/model-danych.md:280-296`): `to` (email), `template` (text: `otp`/`enrollment_confirmation`/`reminder`), `status` (select: `queued`/`sent`/`failed`), `error` (text), `attempts` (number), `pilgrimage` (relation), plus automatyczne `created`.
   Indeksy: `idx_email_messages_to_created` (to, created) — używa go licznik limitów z B-08.
6. `push_subscriptions` (`docs/architecture/model-danych.md:271-278`): `user` (relation → `users`, required), `pilgrimage` (relation → `pilgrimages`, opcjonalna), `endpoint` (text, required, **unikalny**), `p256dh` (text, required), `auth` (text, required), `user_agent` (text).
   Indeks: `CREATE UNIQUE INDEX idx_push_subscriptions_endpoint ON push_subscriptions (endpoint)` — ponowna rejestracja tej samej przeglądarki aktualizuje rekord, nie tworzy drugiego.
   Kolekcja należy do właściciela; regułę `user = @request.auth.id` ustawia B-06 (tutaj reguły pozostają `null`). Powiadomienia push to zadanie `C-03` i wymagają **ADR-0012** (nowy cel przetwarzania danych) — ta migracja tworzy wyłącznie miejsce na dane.
7. **Zakaz:** nie dodawaj do `email_messages` żadnego pola z kodem, jego skrótem ani identyfikatorem OTP. Kody żyją w `_otps` i tylko tam. Test z kroku 10 tego pilnuje.
8. Wszystkie reguły dostępu ustaw na `null` (zamknięte) — otwiera je B-06.
9. Zastosuj migrację i sprawdź `migrate history`.
10. Uzupełnij `apps/api/README.md` o tabelę pięciu kolekcji oraz zdanie: „Kody OTP nie są zapisywane w `email_messages`; trzyma je systemowa kolekcja `_otps`”.

**Kontrakt / interfejsy:**
- `favorites.item_id` wskazuje rekord z `songs` albo `prayers` zależnie od `item_type`; **brak więzu klucza obcego** — integralność zapewnia walidacja zapisu (B-10) i cykliczne czyszczenie sierot (E8).
- `access_logs.action` ma cztery wartości: `list_participants`, `view_participant`, `export_participants`, `delete_data`. Są to wartości z modelu danych — B-11 i E3 (E3-12, E3-13) używają dokładnie tych stringów.
- `email_messages.template` przyjmuje wartości `otp`, `enrollment_confirmation`, `reminder`; wiersz OTP zapisuje B-08, a jego status aktualizuje B-09 (`queued` → `sent`/`failed`).
- Indeksy są kontraktem wydajnościowym: lista uczestników, licznik limitów i retencja logów polegają na nich.
- Rekordy w `user_points` i `favorites` są widoczne **wyłącznie** dla właściciela (reguła z B-06).
- `push_subscriptions` jest widoczna **wyłącznie** dla właściciela (`user = @request.auth.id`, `docs/architecture/model-danych.md:280-283`); `endpoint` jest unikalny w skali systemu.

**Testy (obowiązkowe):**
- `tests/integration/userdata-collections.test.mjs`: (a) pięć kolekcji istnieje z kompletem pól; (b) cztery indeksy z kroków 2–6 są obecne; (c) `favorites.item_type` ma dokładnie wartości `song` i `prayer`.
- Test pozytywny: `POST /api/collections/favorites/records` z tokenem superusera → `200`.
- **Test negatywny (duplikat ulubionego):** drugi identyczny rekord w `favorites` → `400` (naruszenie indeksu unikalnego).
- **Test negatywny (brak kodu OTP w bazie):** żądanie kodu OTP, następnie odczyt wszystkich rekordów `email_messages` i sprawdzenie, że **żadne** pole nie zawiera 6-cyfrowego kodu ani wartości zwróconej w polu `otpId`; dodatkowo sprawdzenie, że żadne pole kolekcji nie nazywa się `otp`, `code` ani `otp_id`.
- **Test negatywny (nieznana akcja):** `POST /api/collections/access_logs/records` z `action: "read"` → `400`.
- **Test negatywny (cudza subskrypcja):** użytkownik A listuje `push_subscriptions` → nie widzi rekordu użytkownika B (lista pusta, bez wycieku treści).
- **Test negatywny (duplikat `endpoint`):** drugi rekord z tym samym `endpoint` → `400` (naruszenie indeksu unikalnego).
- Komenda: `node --test tests/integration/userdata-collections.test.mjs`.

**Kryteria akceptacji:**
- [ ] Pięć kolekcji istnieje z kompletem pól z rozdz. 3.10–3.13 (w tym `push_subscriptions`, rozdz. 3.11.1).
- [ ] `favorites` jest jedną kolekcją polimorficzną z indeksem unikalnym na czterech polach.
- [ ] `access_logs` ma dokładnie cztery dozwolone akcje i indeks na `created`.
- [ ] W `email_messages` nie ma żadnego pola z kodem OTP ani jego identyfikatorem (potwierdzone testem negatywnym).
- [ ] Reguły wszystkich pięciu kolekcji mają wartość `null` i są otwierane dopiero w B-06.
- [ ] `push_subscriptions` ma unikalny indeks na `endpoint`, a regułę właściciela ustawia B-06.

**Dowód wykonania (wymagany w PR):**
- `node --test tests/integration/userdata-collections.test.mjs` → wklejony wynik.
- `docker compose exec api /pb/pocketbase migrate history` → wklejony wiersz `1751000300_userdata`.
- Wklejona definicja `favorites` z API (pola + indeks unikalny) i definicja `access_logs` (wartości `action`).
- Wklejony wynik testu negatywnego „brak kodu OTP w bazie”.
- Wklejona definicja `push_subscriptions` z API (pola + indeks unikalny `idx_push_subscriptions_endpoint`).

**ADR:** ADR-0010 § 3, 4 i 6 (zgody i ich wersjonowanie, retencja 12 miesięcy dla logów, rejestrowanie dostępu), ADR-0003 § 3 (kod w bazie systemowej, nie w naszej kolekcji), ADR-0002 § 3 (schema wyłącznie migracjami).
**Ryzyka / uwagi:** `favorites` nie ma więzów klucza obcego, więc po skasowaniu pieśni mogą zostać sieroty — obsługa sierot należy do E8 (retencja i czyszczenie); nie dokładaj tu kaskad, bo usunięcie pieśni nie może usuwać ulubionych innych użytkowników bez decyzji. Nazwa pola w `access_logs` to `user` (nie `actor`) i wartości akcji są czteroelementowe — jeżeli E3 (E3-12) używa innych nazw, to E3 wymaga korekty, a nie migracja (patrz Ryzyka w B-11). Uwaga o `push_subscriptions`: tabela reguł w `docs/architecture/model-danych.md` § 4 nie ma jeszcze wiersza dla tej kolekcji — regułę ustawiamy zgodnie z rozdz. 3.11.1 (`user = @request.auth.id`), a uzupełnienie tabeli to zadanie dokumentacyjne w E9.
**Rozmiar:** M

---

## B-06 — Reguły dostępu dla wszystkich kolekcji i testy negatywne

**Cel:** wszystkie kolekcje dostają reguły z tabeli w rozdz. 4 modelu danych, a zestaw testów dowodzi czarnego na białym, że użytkownik A nie widzi danych użytkownika B, że nikt nie widzi danych innej pielgrzymki i że osoba niezalogowana nie widzi niczego.

**Kontekst:** To najważniejsze zadanie całego epiku. `docs/architecture/model-danych.md:37-40` mówi wprost: „dokładna semantyka operatorów w regułach PocketBase (`@request.auth.id`, porównania z pustym stringiem, obsługa `null`) **musi być zweryfikowana testem integracyjnym**… Reguły poniżej są **projektem intencji, nie sprawdzonym kodem**”. Pytanie otwarte nr 5 w `docs/architecture/model-danych.md:379` dotyczy dokładnie składni `@request.auth.id = ""`. Reguły są tekstem, a nie SQL-em, więc literówka nie wywala aplikacji — tylko **cicho przepuszcza dane** (`docs/recon/04-backend-eval.md:197`, ryzyko 14). AGENTS.md § 9.2 czyni test reguł obowiązkowym dla każdej nowej kolekcji, a test negatywny ważniejszym od pozytywnego.

**Zależy od:** B-02, B-03, B-04, B-05, B-07

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/api/migrations/1751000400_access_rules.js` | reguły `list`/`view`/`create`/`update`/`delete` dla wszystkich 14 kolekcji |
| utwórz | `tests/integration/helpers/api.mjs` | `apiUrl()`, `asAdmin()`, `asUser(email)`, `listRecords()`, `createRecord()`, `updateRecord()` |
| utwórz | `tests/integration/rules/access-rules.test.mjs` | macierz pozytywnych i negatywnych przypadków reguł |
| zmień | `apps/api/README.md` | tabela „kolekcja → kto może → dokładny string reguły → status weryfikacji” |
| zmień | `package.json` (root) | skrypt `test:api` = `node --test tests/integration/` |

**Jak to zrobić (kroki):**
1. Utwórz `tests/integration/helpers/api.mjs` — **jeden** helper dla wszystkich zadań E1 (B-07…B-14 go używają; nie twórz drugiego).
   `apiUrl()` zwraca `process.env.PB_URL || "http://127.0.0.1:8090"`.
   `asAdmin()` wysyła `POST /api/collections/_superusers/auth-with-password` z `PB_ADMIN_EMAIL`/`PB_ADMIN_PASSWORD` i zwraca nagłówek `Authorization`.
   `asUser(email)` wykonuje trzy kroki: `POST /api/collections/users/request-otp` → odczyt `otpId`; `GET /api/ordynariat/test/last-otp?email=<adres>` → kod (endpoint powstaje w B-07 i działa **tylko** poza produkcją); `POST /api/collections/users/auth-with-otp` z ciałem `{ otpId, password: kod }` → `{ token, record }`.
   `listRecords(collection, auth, query)` zwraca `{ status, items }` **bez rzucania wyjątku** na 4xx — testy negatywne muszą widzieć kod odpowiedzi, nie wyjątek.
2. Utwórz `apps/api/migrations/1751000400_access_rules.js`. Reguły ustawiaj przez `app.findCollectionByNameOrId("...")` + `collection.listRule = ...` + `app.save(collection)`. Dokładne stringi:
   `users`: `listRule = viewRule = 'id = @request.auth.id'`, `createRule = ''` (otwarta rejestracja), `updateRule = deleteRule = 'id = @request.auth.id || @request.auth.role = "admin"'`.
   `pilgrimages`: `listRule = viewRule = 'status = "published" || @request.auth.role = "admin"'`; `createRule = updateRule = deleteRule = '@request.auth.role = "admin"'`.
   `groups`: `listRule = viewRule = 'pilgrimage.status = "published" || @request.auth.role = "admin"'`; zapis: `'@request.auth.role = "admin"'`.
   `participants`: `listRule = viewRule = 'user = @request.auth.id || @request.auth.role = "admin"'`;
   `createRule = '(@request.auth.id != "" && user = @request.auth.id) || (@request.auth.id = "" && user = "" && pilgrimage.status = "published" && pilgrimage.enrollment_open = true) || @request.auth.role = "admin"'`;
   `updateRule = '(user = @request.auth.id && status != "cancelled") || @request.auth.role = "admin"'`; `deleteRule = '@request.auth.role = "admin"'`.
   `songs`, `prayers`, `map_points`, `plan_days`: `listRule = viewRule = '(pilgrimage.status = "published" && is_published = true) || @request.auth.role = "admin"'`; zapis: `'@request.auth.role = "admin"'`.
   `events`: `listRule = viewRule = '(pilgrimage.status = "published" && day.is_published = true) || @request.auth.role = "admin"'`; zapis: `'@request.auth.role = "admin"'` (kolekcja `events` nie ma własnego pola publikacji — publikacja wynika z dnia i pielgrzymki).
   `user_points`, `favorites`, `push_subscriptions`: wszystkie cztery operacje `'user = @request.auth.id'` (widoczność wyłącznie właściciela — `docs/architecture/model-danych.md:280-283`).
   `access_logs`: `listRule = viewRule = '@request.auth.role = "admin"'`, `createRule = updateRule = deleteRule = null` (zapis wyłącznie z hooka — kod po stronie serwera zapisuje przez `$app.save()`, omijając reguły API).
   `email_messages`: `listRule = viewRule = '@request.auth.role = "admin"'`, `createRule = null`, `updateRule = deleteRule = '@request.auth.role = "admin"'`.
3. **Nie ufaj składni z kroku 2.** Uruchom testy i dla każdej reguły, która nie działa zgodnie z intencją, popraw string i **zapisz działającą wersję** w tabeli w `apps/api/README.md` wraz z informacją, co było nie tak. Reguła bez testu nie istnieje.
4. Zastosuj migrację i sprawdź efekt: `docker compose -f infra/docker/docker-compose.yml up -d --force-recreate api`, potem `GET /api/collections` z tokenem superusera → każda kolekcja ma wszystkie pięć reguł ustawionych zgodnie z tabelą.
5. Zbuduj dane testowe (przez `asAdmin()`): pielgrzymka A (status `published`, `enrollment_open: true`) i pielgrzymka B (status `draft`). W A: dwa zapisy — uczestnik `a1@example.com` i `a2@example.com`; w B: jeden zapis `b1@example.com`. Wszystkie dane fikcyjne (AGENTS.md § 5).
6. Napisz macierz przypadków tak, by każdy wiersz tabeli z rozdz. 4 miał co najmniej jeden test pozytywny i jeden negatywny. Nazwy testów w konwencji: `<kolekcja> — <rola> — <operacja> — <oczekiwany wynik>`.
7. Dodaj do `package.json` (root) skrypt `"test:api": "node --test tests/integration/"` i uruchom `npm run test:api`.
8. Uzupełnij `apps/api/README.md` tabelą: kolekcja → rola → dozwolona operacja → **dokładny string reguły** → czy potwierdzona testem. Tabela jest źródłem prawdy dla E3 i E6; `docs/architecture/reguly-dostepu.md` powstaje dopiero w E6 (T-06) jako dokument przekrojowy — nie twórz go tutaj, żeby nie było dwóch wersji. Test z tego zadania (`tests/integration/rules/access-rules.test.mjs`) jest szybką bramką E1 bez zależności od Vitest; E6 (T-06) przenosi tę samą macierz na wspólny harness (`tests/integration/access-rules/**`, T-02) i ta wersja jest docelowa.

**Kontrakt / interfejsy:**
- `tests/integration/helpers/api.mjs` eksportuje: `apiUrl(): string`, `asAdmin(): Promise<{ token: string }>`, `asUser(email: string): Promise<{ token: string, record: object }>`, `listRecords(collection: string, auth: { token?: string } | null, query?: string): Promise<{ status: number, items: any[] }>`, `createRecord(collection: string, body: object, auth: { token?: string } | null): Promise<{ status: number, body: any }>`, `updateRecord(collection: string, id: string, body: object, auth): Promise<{ status: number }>`. Zmienne środowiskowe: `PB_URL`, `PB_ADMIN_EMAIL`, `PB_ADMIN_PASSWORD`.
- Reguła „nie widzi” oznacza dla testu jedną z trzech rzeczy i **każda jest akceptowana**: pusta lista przy `200`, `403` albo `404`. Test failuje wtedy i tylko wtedy, gdy w odpowiedzi pojawi się rekord, którego nie powinno być. Kod statusu sam w sobie nie jest dowodem.
- `@request.auth.role` to pole z kolekcji `users` (select). Zmiana nazwy pola `role` wymaga zmiany **wszystkich** reguł w tym pliku.
- Tabela w `apps/api/README.md` jest kontraktem dla E3 (guardy i log dostępu), E6 (T-06) i E8 (dostęp do danych).

**Testy (obowiązkowe):**
- `asUser('a1@example.com')` listuje `participants` → dokładnie jeden rekord (własny); w odpowiedzi **nie ma** identyfikatora rekordu `a2@example.com` ani `b1@example.com`.
- `asUser('a1@example.com')` próbuje odczytać rekord uczestnika `a2@example.com` po identyfikatorze → brak danych (`403`/`404`), nigdy treść rekordu.
- `asUser('a1@example.com')` próbuje zmienić rekord `a2@example.com` → odrzucone, a rekord w bazie pozostaje niezmieniony (sprawdź ponownym odczytem jako admin).
- `asUser('a1@example.com')` listuje `participants` z filtrem na pielgrzymkę B → pusta lista.
- `asUser('a1@example.com')` próbuje utworzyć rekord w `participants` z `user` wskazującym inne konto → odrzucone.
- `asUser('a1@example.com')` czyta treści pielgrzymki B (status `draft`) → pusta lista; te same treści w pielgrzymce A (`published`, rekord opublikowany) → widoczne.
- `asUser('a1@example.com')` próbuje zapisać `songs`, `prayers`, `pilgrimages`, `groups` → odrzucone dla wszystkich czterech.
- `asUser('a1@example.com')` czyta `access_logs` i `email_messages` → pusta lista; próba zapisu do `access_logs` → odrzucona (test eskalacji w B-10 sprawdza rolę, ten sprawdza kolekcję).
- Żądanie **bez tokenu** do każdej kolekcji z danymi osobowymi (`participants`, `users`, `favorites`, `user_points`, `access_logs`, `email_messages`) → zero rekordów w odpowiedzi (pętla po liście kolekcji; nowa kolekcja z danymi osobowymi musi zostać dodana do tej listy).
- Test pozytywny: `asAdmin()` widzi rekordy z obu pielgrzymek; `asUser('a1@example.com')` widzi własny rekord i tylko jego.
- **Test negatywny, który dowodzi, że testy nie są puste:** na kopii gałęzi zmień w `1751000400_access_rules.js` regułę `listRule` kolekcji `participants` na `""`, przebuduj kontener i uruchom testy — przypadki negatywne **muszą** być czerwone. Wróć do poprawnej reguły.
- Komenda: `npm run test:api` (albo `node --test tests/integration/rules/access-rules.test.mjs`).

**Kryteria akceptacji:**
- [ ] Wszystkie 14 kolekcji ma ustawione pięć reguł; żadna nie ma wartości „domyślnej” ani pustej reguły zapisu.
- [ ] Każdy wiersz tabeli z `docs/architecture/model-danych.md:316-326` ma co najmniej jeden test pozytywny i jeden negatywny.
- [ ] Test „A nie widzi B” i test „A nie widzi innej pielgrzymki” przechodzą i są nazwane wprost w wyniku.
- [ ] Celowe otwarcie reguły (`""`) powoduje czerwone testy negatywne; wynik obu przebiegów jest wklejony.
- [ ] Tabela w `apps/api/README.md` zawiera **dokładne, działające** stringi reguł, a nie intencje.

**Dowód wykonania (wymagany w PR):**
- `npm run test:api` → wklejony wynik z liczbą przypadków (osobno liczba negatywnych).
- Przebieg na kopii z celowo otwartą regułą `participants.listRule` → wklejone czerwone testy negatywne; potem przebieg po przywróceniu → zielony.
- Wklejona tabela reguł z `apps/api/README.md` (14 wierszy).
- Wklejona odpowiedź `GET /api/collections/participants` z sekcją reguł (dowód, że migracja faktycznie je ustawiła).

**ADR:** ADR-0006 pkt 2 (test reguł dostępu obowiązkowy, negatywny ważniejszy od pozytywnego), ADR-0010 § 6 (zakres dostępu: własny rekord, pielgrzymka organizatora), ADR-0002 § 3-4 (reguły w migracjach, nie w panelu), AGENTS.md § 9.2.
**Ryzyka / uwagi:** (1) Reguły PocketBase to filtry-tekstowe — **każdy** string z kroku 2 wymaga potwierdzenia testem; jeśli któraś reguła nie działa, popraw ją i opisz różnicę, zamiast „zostawić jak w dokumencie”. (2) Reguła nie potrafi wyrazić „wszystko oprócz pola `role`” ani „tylko własne dane kontaktowe” — te dwa ograniczenia realizuje hook z B-10, a nie reguła; nie próbuj ich wyrażać filtrem. (3) Model danych mówi o „swoich pielgrzymkach” organizatora (`docs/architecture/model-danych.md:31`), ale **nie ma relacji przypisania organizatora do pielgrzymki** — zaimplementowana reguła daje roli `admin` dostęp do wszystkich pielgrzymek. To luka modelu, nie błąd migracji: wymaga decyzji (pole `pilgrimages.organizers` + nowy ADR) i nie może zostać rozstrzygnięta po cichu w tym zadaniu. (4) Wyłączenie reguł „na czas testów” w kodzie produkcyjnym jest zakazane (AGENTS.md § 5) — dowód z celowo otwartą regułą wykonuje się na kopii gałęzi i nie commituje. (5) Testy logują się przez OTP, a wbudowany limit to 5 prób na 180 s — nie używaj tego samego adresu w wielu przypadkach bez ponownego żądania kodu.
**Rozmiar:** L

---

## B-07 — Hook samodzielnej rejestracji przy pierwszym żądaniu kodu

**Cel:** pierwsze żądanie kodu dla nieznanego adresu zakłada konto w `users` z rolą `user`, dzięki czemu nowy użytkownik może się zalogować; przy okazji powstaje dev-only endpoint odczytu ostatniego kodu, bez którego żaden test reguł nie ma jak się zalogować.

**Kontekst:** PocketBase **nie tworzy** konta przy okazji `request-otp` — inaczej niż logowanie hasłem (`docs/adr/0003-auth-email-otp.md:109-113`, `docs/architecture/model-danych.md:42-47`). Bez hooka `onRecordRequestOTPRequest` nowy użytkownik **nigdy się nie zaloguje**: żądanie kodu zwróci sukces, ale konto nie powstanie. To najczęstsza pułapka tego przepływu i pierwszy test integracyjny całego projektu (`docs/adr/0011-pocketbase-0-40-ustalenia.md:84-89`). Hook jest dostępny w JSVM 0.40.5 (`docs/recon/04-backend-eval.md:28`, źródło S12). Endpoint testowy jest wymagany przez E6 (T-10) i musi być wyłączony na produkcji.

**Zależy od:** B-02

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/api/hooks/onRecordRequestOTPRequest.pb.js` | `onRecordRequestOTPRequest` (rejestracja), `routerAdd` dla dev-only endpointu testowego |
| utwórz | `apps/api/hooks/lib/test-mailbox.js` | pamięć procesu: `remember(email, code, otpId)`, `last(email)`, `clear()` |
| utwórz | `tests/integration/otp-registration.test.mjs` | testy rejestracji i normalizacji adresu |
| zmień | `apps/api/README.md` | opis endpointu testowego i warunku, pod jakim działa |

**Jak to zrobić (kroki):**
1. Utwórz `apps/api/hooks/lib/test-mailbox.js` (bez sufiksu `.pb.js`, więc PocketBase go nie załaduje automatycznie — będzie wymagany przez hook). Trzyma `Map` w pamięci procesu: `remember(email, code, otpId)` zapisuje `{ code, otpId, at }`, `last(email)` zwraca ostatni wpis albo `null`, `clear()` czyści mapę (używane w testach). Pamięć procesu jest tu zaletą: **kod nigdy nie trafia do logów ani do bazy**.
2. W `apps/api/hooks/onRecordRequestOTPRequest.pb.js` zarejestruj `onRecordRequestOTPRequest((e) => { ... })`:
   pobierz adres z żądania, znormalizuj go (przycięcie białych znaków + `toLowerCase()`),
   poszukaj rekordu w `users` przez `$app.findAuthRecordByEmail("users", email)` w bloku `try/catch` (brak rekordu to nie błąd),
   jeżeli rekord nie istnieje — utwórz nowy przez `new Record(collection)`, ustaw `email`, `role = "user"`, `consent_marketing = false`, `verified = true` i zapisz przez `$app.save(record)`,
   jeżeli rekord **istnieje** — nie zmieniaj mu roli ani innych pól (nadanie roli `admin` musi przetrwać ponowne logowanie).
3. Hook **nie może** przerywać przepływu: po wykonaniu pracy wywołaj `e.next()`. Wyjątek w tym hooku oznacza, że użytkownik nie dostanie kodu.
4. Obsłuż wyścig: dwóch równoległych żądań dla tego samego nowego adresu nie może utworzyć dwóch kont. Zapisz rekord w `try/catch` i przy błędzie unikalności ponów odczyt przez `findAuthRecordByEmail`. E-mail w kolekcji `auth` jest unikalny, więc baza jest ostatnią linią obrony.
5. W tym samym pliku zarejestruj endpoint testowy:
   `routerAdd("GET", "/api/ordynariat/test/last-otp", (c) => { ... })`.
   Warunek działania: `$os.getenv("APP_ENV") !== "production"`. Gdy warunek nie jest spełniony, zwróć `404` **bez** ciała (endpoint nie może nawet ujawniać, że istnieje).
   Odpowiedź: `{ "code": "<6 cyfr>", "otpId": "<id>", "sentAt": "<ISO>" }` albo `404`, gdy nie ma zapisanego kodu dla adresu.
   Adres bierz z parametru zapytania `email` i normalizuj tak samo jak w kroku 2.
6. W `onMailerRecordOTPSend((e) => { ... })` w tym samym pliku (pełna obsługa treści i SMTP jest w B-09) zapisz kod w test-mailboxie: odczytaj kod z kontekstu wysyłki (pole OTP w rekordzie zdarzenia) i wywołaj `remember(email, code, otpId)`. Wywołaj `e.next()` na końcu.
7. Zrestartuj kontener: `docker compose -f infra/docker/docker-compose.yml restart api`. Błąd składni w hooku pojawia się w `docker compose logs api` — sprawdź logi po restarcie, zanim uznasz, że hook działa.
8. Napisz `tests/integration/otp-registration.test.mjs` z użyciem helpera z B-06.
9. Sprawdź ręcznie pełny przepływ: `Invoke-RestMethod -Method Post -Uri http://localhost:8090/api/collections/users/request-otp -ContentType "application/json" -Body '{"email":"nowy@example.com"}'` → odpowiedź z `otpId`; `Invoke-RestMethod "http://localhost:8090/api/ordynariat/test/last-otp?email=nowy@example.com"` → kod; `POST .../auth-with-otp` z `{ otpId, password }` → token.

**Kontrakt / interfejsy:**
- `POST /api/collections/users/request-otp` z ciałem `{ "email": "<adres>" }` → `200` i `{ "otpId": "<id>" }`; odpowiedź jest identyczna dla istniejącego i nieistniejącego adresu (brak enumeracji kont).
- `GET /api/ordynariat/test/last-otp?email=<adres>` → `{ code, otpId, sentAt }` **tylko** gdy `APP_ENV !== "production"`; w przeciwnym razie `404`. Endpoint nie loguje kodu i nie zapisuje go w bazie.
- `POST /api/collections/users/auth-with-otp` z ciałem `{ "otpId": "<id>", "password": "<6 cyfr>" }` → `{ token, record }`.
- Nowy rekord w `users` ma zawsze: `role = "user"`, `consent_marketing = false`, `verified = true`, `email` w postaci znormalizowanej (małe litery).
- Hook nie tworzy rekordu dla adresu, który już istnieje, i nie nadpisuje roli `admin`.
- Nazwy hooków są kontraktem z E6 (T-08) i E2 (F-07): `onRecordRequestOTPRequest`, `onMailerRecordOTPSend`.

**Testy (obowiązkowe):**
- `tests/integration/otp-registration.test.mjs`: (a) pierwsze `request-otp` dla nowego adresu tworzy dokładnie jeden rekord w `users` z `role = "user"`; (b) drugie żądanie dla tego samego adresu **nie** tworzy drugiego rekordu (liczba rekordów nadal 1); (c) pełny przepływ: żądanie → kod z endpointu testowego → `auth-with-otp` → odpowiedź zawiera `token` i `record.role === "user"`.
- Normalizacja: `Nowy@Example.COM` i `nowy@example.com` to **jedno** konto (drugie żądanie nie tworzy rekordu; logowanie kodem działa dla obu zapisów).
- Rola nie jest nadpisywana: ustaw ręcznie `role = "admin"` istniejącemu użytkownikowi, wywołaj `request-otp`, sprawdź, że rola nadal ma wartość `admin`.
- **Test negatywny (produkcja):** uruchom kontener z `APP_ENV=production` i wywołaj `GET /api/ordynariat/test/last-otp` → `404`, a ciało odpowiedzi **nie** zawiera kodu ani informacji o koncie.
- **Test negatywny (zły adres):** `request-otp` z adresem bez domeny (`"nie-adres"`) → `400` i **żaden** nowy rekord w `users` nie powstaje.
- **Test negatywny (brak kodu w logach):** po żądaniu kodu sprawdź `docker compose logs api --since 1m` → wiersze nie zawierają kodu zwróconego przez endpoint testowy.
- Komenda: `node --test tests/integration/otp-registration.test.mjs`.

**Kryteria akceptacji:**
- [ ] Nowy adres e-mail po pierwszym `request-otp` ma konto z rolą `user` i może się zalogować kodem (dowód: token w odpowiedzi).
- [ ] Ponowne żądanie kodu nie tworzy duplikatu konta i nie zmienia roli istniejącego użytkownika.
- [ ] Endpoint testowy zwraca kod poza produkcją i `404` przy `APP_ENV=production`.
- [ ] Kod OTP nie pojawia się w logach kontenera ani w żadnej kolekcji bazy (dowód: wklejone logi i wynik testu z B-05).
- [ ] `docker compose logs api` po restarcie nie zawiera błędów ładowania hooka.

**Dowód wykonania (wymagany w PR):**
- `node --test tests/integration/otp-registration.test.mjs` → wklejony wynik.
- Wklejony ciąg poleceń PowerShell: `request-otp` → `last-otp` → `auth-with-otp` z widocznym tokenem (kod zamaskowany gwiazdkami).
- `docker compose logs api --since 1m` → wklejone 5 linii po żądaniu kodu (bez kodu w treści).
- Wklejony wynik testu negatywnego z `APP_ENV=production` (`404`).

**ADR:** ADR-0003 § 1 i 6 (wbudowane OTP, brak enumeracji kont), ADR-0011 § 5 (hook rejestracji jest obowiązkowy), ADR-0010 § 9 (kod nigdy w logach ani w odpowiedzi API), AGENTS.md § 9.3 (testy nie wychodzą do sieci).
**Ryzyka / uwagi:** Endpoint testowy jest **jedynym** miejscem w systemie, które oddaje kod poza e-mail — dlatego jego warunek (`APP_ENV !== "production"`) musi być sprawdzany wewnątrz handlera, a nie tylko w konfiguracji builda. Nie zapisuj kodu w bazie ani w logach, nawet w dev: pamięć procesu wystarcza i nie tworzy śladu RODO. Jeśli testy uruchamiane są równolegle, `clear()` w `afterEach` jest obowiązkowe — inaczej jeden test odczyta kod z drugiego.
**Rozmiar:** M

---

## B-08 — Limity wysyłki kodu per e-mail: 1 na 60 s i 5 na godzinę

**Cel:** własny hook egzekwuje limity, których PocketBase nie ma: maksymalnie jedna wysyłka kodu na dany adres w 60 sekund i maksymalnie pięć wysyłek na godzinę; szóste żądanie w godzinie kończy się `429`.

**Kontekst:** Wbudowany limiter PocketBase jest **domyślnie wyłączony** i kluczuje po **adresie IP**, nie po e-mailu (`docs/recon/04-backend-eval.md:93`, `docs/adr/0011-pocketbase-0-40-ustalenia.md:71-83`), więc wymagania z `docs/adr/0003-auth-email-otp.md:81-82` („maks. 1 wysyłka na 60 s”, „maks. 5 wysyłek na godzinę”) **nie są spełnione z pudełka**. Limit per IP jest przy tym szkodliwy dla naszych użytkowników: pielgrzymi dzielą jedno WiFi, więc restrykcyjny próg blokuje całą grupę (`docs/architecture/operacje.md:216`). Limit per e-mail jest też jedyną ochroną przed nabiciem 10 świeżych kodów, przy których PocketBase przestaje wysyłać nowe wiadomości (`docs/architecture/model-danych.md:306`).

**Zależy od:** B-05, B-07

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/api/hooks/otpRateLimit.pb.js` | `onRecordRequestOTPRequest` z licznikiem: okno 60 s i 3600 s na adres |
| zmień | `apps/api/hooks/onRecordRequestOTPRequest.pb.js` | wywołanie sprawdzenia limitów przed utworzeniem kodu (jeden łańcuch hooków) |
| utwórz | `tests/integration/otp-limits.test.mjs` | testy progów i testy negatywne |
| zmień | `docs/architecture/auth-kontrakt.md` | sekcja limitów per e-mail: progi, źródło licznika, treść komunikatu |

**Jak to zrobić (kroki):**
1. Licznikiem jest kolekcja `email_messages` (B-05) — **nie** tworzymy nowej kolekcji. Każde przyjęte żądanie kodu zapisuje wiersz `{ to: <adres>, template: "otp", status: "queued", attempts: 0 }` **przed** próbą wysyłki. Dzięki temu limit działa nawet wtedy, gdy SMTP zawiedzie.
2. W `apps/api/hooks/otpRateLimit.pb.js`, w hooku `onRecordRequestOTPRequest`, przed utworzeniem kodu:
   `const sixty = $app.findRecordsByFilter("email_messages", "to = {:email} && created > {:since}", "-created", 1, 0, { email, since: <ISO sprzed 60 s> })` — jeżeli wynik niepusty, przerwij żądaniem 429;
   `const hour = $app.findRecordsByFilter("email_messages", "to = {:email} && created > {:since} && template = 'otp'", "", 0, 0, { email, since: <ISO sprzed 3600 s> })` — jeżeli liczba wierszy jest równa 5 lub większa, przerwij żądaniem 429.
   Wartości progów czytaj z `$os.getenv("OTP_COOLDOWN_SECONDS", "60")` i `$os.getenv("OTP_MAX_PER_HOUR", "5")`.
3. Przerwanie żądania: `throw new ApiError(429, "Zbyt wiele żądań o kod. Spróbuj ponownie później.")` — treść komunikatu jest kontraktem dla UI (E2 F-07 pokazuje ją użytkownikowi). **Weryfikacja składni:** jeżeli w 0.40.5 `ApiError` nie jest dostępny w JSVM, przerwij przez `e.httpContext.response().header().set("Retry-After", "<sekundy>")` i odpowiedź 429 zapisaną w kontekście, a wynik zapisz w `auth-kontrakt.md`. Status musi być `429` — nie 500 i nie 400.
4. Zapisz wiersz w `email_messages` **po** sprawdzeniu limitów, a przed wysyłką: `$app.save(new Record(...))`. Ustaw `to` na adres znormalizowany (tak samo jak w B-07), żeby limit działał spójnie dla `Jan@Example.com` i `jan@example.com`.
5. Kontrakt z B-09: ten hook tworzy wiersz ze statusem `queued`; B-09 aktualizuje go do `sent` (zwiększając `attempts`) albo `failed` (wpisując `error`). Nie duplikuj tej logiki w obu zadaniach.
6. Ustaw kolejność hooków: limit musi działać **przed** utworzeniem kodu i wysyłką, ale **po** rejestracji użytkownika z B-07 (rejestracja nie może być blokowana limitem — inaczej nowy użytkownik nie powstanie). Jeśli kolejność zgłoszeń w JSVM okaże się inna, przenieś rejestrację do tego samego pliku i wywołaj ją jawnie jako pierwszą.
7. Zrestartuj kontener i napisz testy.
8. Uzupełnij `docs/architecture/auth-kontrakt.md`: tabela limitów (1/60 s per e-mail z hooka, 5/h per e-mail z hooka, 5 prób/180 s wbudowane i niekonfigurowalne, N/h per IP z ustawień) oraz zdanie o zachowaniu przy 10 świeżych kodach.
9. Zmienna `OTP_COOLDOWN_SECONDS` domyślnie `60`, `OTP_MAX_PER_HOUR` domyślnie `5` — dopisz obie do `.env.example` z komentarzem, że zmiana wartości to decyzja produktowa.

**Kontrakt / interfejsy:**
- `OTP_COOLDOWN_SECONDS = 60` (jedna wysyłka na adres w tym oknie), `OTP_MAX_PER_HOUR = 5` (pięć wysyłek na adres w 3600 s).
- Odpowiedź przy przekroczeniu: `429` z komunikatem po polsku, zrozumiałym dla osoby nietechnicznej; przy wariancie z `Retry-After` — nagłówek zawiera liczbę sekund dozwolonego ponowienia.
- Licznik: wiersze w `email_messages` z `template = "otp"`; pole `created` prowadzi PocketBase (UTC).
- Zakres: limit dotyczy wyłącznie żądań kodu (`request-otp`), nie weryfikacji kodu. Weryfikacja ma własny limit 5 prób/180 s, wbudowany i niekonfigurowalny (`docs/recon/04-backend-eval.md:21`).
- E2 (F-07) pokazuje użytkownikowi odliczanie 60 s i komunikat „użyj kodu z poprzedniej wiadomości” — ten hook jest źródłem prawdy dla obu zachowań.

**Testy (obowiązkowe):**
- `tests/integration/otp-limits.test.mjs`: (a) pierwsze żądanie dla adresu → `200`; (b) natychmiastowe drugie żądanie dla **tego samego** adresu → `429`; (c) żądanie dla **innego** adresu w tym samym momencie → `200` (dowód, że limit jest per e-mail, a nie globalny).
- **Test negatywny (szóste żądanie w godzinie):** wyślij pięć żądań dla jednego adresu, rozsuwając je w czasie powyżej okna 60 s (w teście użyj pięciu różnych adresów, aby nie czekać — patrz uwaga niżej) → szóste żądanie musi zwrócić `429`. Realizacja bez czekania: wywołaj hook z wstrzykniętym czasem albo ustaw w kontenerze testowym `OTP_COOLDOWN_SECONDS=0` i wykonaj sześć żądań pod rząd — piąte przechodzi, szóste zwraca `429`.
- **Test negatywny (po przekroczeniu limitu nie powstaje nowy wiersz):** po szóstym żądaniu liczba wierszy w `email_messages` dla tego adresu wynosi dokładnie 5.
- **Test pozytywny (odblokowanie po oknie):** z `OTP_COOLDOWN_SECONDS=2` dwa żądania w odstępie 3 s kończą się `200` (dowód, że okno faktycznie mija, a nie blokuje na stałe).
- Komenda: `OTP_COOLDOWN_SECONDS=0 node --test tests/integration/otp-limits.test.mjs` — wolny przypadek z prawdziwym oczekiwaniem 61 s oznacz jako pomijalny przez `SKIP_SLOW=1` i udokumentuj to w README.

**Kryteria akceptacji:**
- [ ] Drugie żądanie kodu dla tego samego adresu w ciągu 60 s zwraca `429`, a żądanie dla innego adresu w tym samym czasie przechodzi.
- [ ] Szóste żądanie w ciągu godziny dla jednego adresu zwraca `429` (wklejony wynik).
- [ ] Limit nie tworzy nowych wierszy w `email_messages` po przekroczeniu progu.
- [ ] Wiersz licznika powstaje przed wysyłką, więc awaria SMTP również jest zliczana.
- [ ] Progi są konfigurowalne zmiennymi środowiskowymi i opisane w `docs/architecture/auth-kontrakt.md`.

**Dowód wykonania (wymagany w PR):**
- `OTP_COOLDOWN_SECONDS=0 node --test tests/integration/otp-limits.test.mjs` → wklejony wynik z widocznym przypadkiem „szóste żądanie → 429”.
- Wklejony wynik `Invoke-RestMethod` dla dwóch żądań pod rząd (drugie z błędem 429).
- Wklejony fragment `auth-kontrakt.md` z tabelą limitów.
- `docker compose exec api ...` albo `Invoke-RestMethod` na `GET /api/collections/email_messages/records?filter=(to='<adres>')` → pięć wierszy, żaden z kodem.

**ADR:** ADR-0003 § 5 (limity per e-mail są wymagane, nie opcjonalne), ADR-0011 § 4 i 6 (podział limitów między narzędzie i nasz kod, zabezpieczenie przed 10 świeżymi kodami), ADR-0002 § 4 (logika spoza CRUD w hookach JS).
**Ryzyka / uwagi:** Limit liczony z wierszy `email_messages` rośnie razem z tą kolekcją — retencja 90 dni (`docs/architecture/rodo.md:73`) jest realizowana w E8; do tego czasu czyś kolekcję w środowisku deweloperskim. Hook nie może blokować rejestracji nowego użytkownika (B-07) — nowe konto musi powstać nawet wtedy, gdy żądanie kodu zostanie odrzucone limitem, inaczej użytkownik nie ma jak się zarejestrować po odblokowaniu. Nie przenoś limitów do UI jako jedynego mechanizmu: cooldown w UI jest dla wygody, ten hook jest dla bezpieczeństwa.
**Rozmiar:** M

---

## B-09 — Szablony e-mail, SMTP i brak kodu OTP w logach

**Cel:** e-mail z kodem ma polską treść z kodem **w treści** (nie w linku), informację „jeśli to nie Ty, zignoruj tę wiadomość”, nazwę pielgrzymki w kontekście; SMTP jest konfigurowany zmiennymi środowiskowymi, ustawienia są szyfrowane kluczem `PB_ENCRYPTION_KEY`, a kod nigdy nie pojawia się w logach.

**Kontekst:** Kod w treści, a nie link, jest wymogiem ADR-0003 § 8: linki padają ofiarą skanerów poczty i prefetchu przeglądarki (`docs/adr/0003-auth-email-otp.md:99`). PocketBase ma wbudowane placeholdery `{OTP}` i `{OTP_ID}` w szablonie OTP (`docs/recon/04-backend-eval.md:96`, źródło S2). Ustawienia PocketBase — w tym dane SMTP — są przechowywane w bazie i mogą być szyfrowane flagą `--encryptionEnv` (`docs/recon/04-backend-eval.md:162`, źródło S21), dlatego kontener z B-01 przekazuje `PB_ENCRYPTION_KEY`. Zakaz logowania kodów jest wprost w ADR-0010 § 9 (`docs/adr/0010-lokalizacja-bezpieczenstwo-danych.md:74`) i w AGENTS.md § 5.

**Zależy od:** B-01, B-02, B-07

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/api/hooks/templates/otp-pl.txt` | treść wiadomości z kodem, po polsku, bez linków |
| zmień | `apps/api/hooks/settings.pb.js` | `onBootstrap`: SMTP, nadawca i szablon z env (plik powstaje w B-02); idempotentnie |
| utwórz | `apps/api/hooks/mailTemplates.pb.js` | `onMailerRecordOTPSend`: podstawienie treści, aktualizacja `email_messages` |
| utwórz | `tests/integration/email-templates.test.mjs` | treść wiadomości, wersja polska, brak linku, brak kodu w logach |
| zmień | `.env.example` | `SMTP_*`, `MAIL_FROM`, `MAIL_FROM_NAME` z opisem wariantu API |

**Jak to zrobić (kroki):**
1. Utwórz `apps/api/hooks/templates/otp-pl.txt` — treść po polsku, bez linków i bez HTML:
   linia 1: `Przewodnik Pielgrzyma — kod potwierdzający`,
   linia 2: pusta,
   linia 3: `Twój kod: {OTP}`,
   linia 4: pusta,
   linia 5: `Kod jest ważny 15 minut. Wpisz go w aplikacji.`,
   linia 6: `Jeśli to nie Ty prosiłeś o kod, zignoruj tę wiadomość — nic się nie stanie.`,
   linia 7: `Nie przekazuj tego kodu nikomu.`.
   W treści **nie umieszczaj** adresu URL, obrazków ani załączników — link w wiadomości z kodem jest dokładnie tym, czego ADR-0003 zabrania.
2. W `apps/api/hooks/settings.pb.js` (plik istnieje od B-02 — dopisz, nie twórz drugiego) rozszerz `onBootstrap` o konfigurację poczty z env:
   `settings.meta.senderName = $os.getenv("MAIL_FROM_NAME", "Przewodnik Pielgrzyma")`,
   `settings.meta.senderAddress = $os.getenv("MAIL_FROM", "noreply@example.com")`,
   `settings.smtp.enabled = true`, `settings.smtp.host`, `settings.smtp.port`, `settings.smtp.username`, `settings.smtp.password` — z `SMTP_*`; `settings.smtp.tls` z `SMTP_TLS`, a gdy puste — z portu (465 → `true`, inny → `false`, ADR-0119).
   Zapisuj ustawienia **tylko wtedy, gdy wartości faktycznie się różnią** (hook działa przy każdym starcie; bezwarunkowy zapis nadpisuje ustawienia z panelu i generuje szum w logach).
   Gdy `SMTP_HOST` jest pusty, **nie** włączaj SMTP i wypisz w logu jedną linię: `SMTP nie skonfigurowane — kody OTP nie będą wysyłane`. Kontener musi wstać mimo braku poczty (dev bez SMTP jest normalnym scenariuszem).
3. Ustaw szablon w konfiguracji kolekcji: w migracji z B-02 (albo nową migracją `1751000500_otp_template.js`, jeśli migracja `1751000000_users` jest już zmergowana — `docs/architecture/operacje.md:200`: „Nigdy nie edytujemy migracji, która trafiła już na produkcję”) ustaw `otp.emailTemplate` na treść z pliku. Placeholdery `{OTP}` i `{OTP_ID}` muszą pozostać nietknięte.
4. Utwórz `apps/api/hooks/mailTemplates.pb.js` i w `onMailerRecordOTPSend`: podstaw treść z pliku (odczyt przez `$os.readFile` z katalogu hooków), zapisz kod do test-mailboxa (B-07), a po udanej wysyłce zaktualizuj wiersz w `email_messages`: `status = "sent"`, `attempts = attempts + 1`. Przy błędzie wysyłki ustaw `status = "failed"`, `attempts` zwiększ, a w `error` wpisz **zredagowany** komunikat dostawcy (bez adresu odbiorcy i bez kodu). Wywołaj `e.next()`.
5. **Nigdy** nie wypisuj kodu ani pełnego adresu e-mail w logach. Adresy w logach aplikacji maskuj do postaci `j***@example.com` (AGENTS.md § 5). Jeżeli do diagnozy potrzebujesz wypisać adres, użyj maskowania.
6. Wariant dostawcy API (Resend/Postmark) **nie** jest częścią tego zadania: rdzeń 0.40.5 wysyła przez SMTP (`docs/recon/04-backend-eval.md:170`), a wysyłka przez HTTP wymaga osobnego hooka i nie została zweryfikowana (`docs/recon/04-backend-eval.md:171`, luka 6). Zmienne `MAIL_API_KEY` i `SMTP_MODE` zostają w `.env.example` jako nieaktywny wariant opisany komentarzem.
7. Zrestartuj kontener i sprawdź w logach, że nie ma błędu konfiguracji SMTP: `docker compose -f infra/docker/docker-compose.yml logs api --since 1m`.
8. Wyślij kod na adres testowy i odczytaj wiadomość z test-mailboxa (B-07), żeby potwierdzić treść. Prawdziwej wysyłki nie wymagamy w testach — testy nie mogą zależeć od zewnętrznego SMTP (AGENTS.md § 9.3).
9. Uzupełnij `.env.example` komentarzami: który zestaw zmiennych jest aktywny, jak wygenerować `PB_ENCRYPTION_KEY` (`openssl rand -base64 32`) i co się stanie po jej utracie (utrata skonfigurowanego SMTP).

**Kontrakt / interfejsy:**
- Zmienne środowiskowe: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`, `MAIL_FROM`, `MAIL_FROM_NAME`, `PB_ENCRYPTION_KEY`.
- Placeholdery szablonu: `{OTP}` (kod) i `{OTP_ID}` (identyfikator rekordu OTP). Oba muszą wystąpić w `otp.emailTemplate`.
- Treść wiadomości: kod **wyłącznie w treści**, zero linków i zero HTML.
- `email_messages.status`: `queued` (B-08) → `sent` albo `failed` (B-09); `attempts` rośnie o 1 na próbę; `error` bez danych osobowych.
- Sender: nazwa z `MAIL_FROM_NAME`, adres z `MAIL_FROM`.
- Brak SMTP w dev nie blokuje startu kontenera — wypisywane jest jedno czytelne ostrzeżenie.

**Testy (obowiązkowe):**
- `tests/integration/email-templates.test.mjs`: (a) `GET /api/collections/users` (jako admin) pokazuje `otp.emailTemplate` zawierający `{OTP}`; (b) wyrenderowana wiadomość zawiera kod zwrócony przez endpoint testowy; (c) treść nie zawiera wzorca URL (`http://` ani `https://`) — test failuje przy jakimkolwiek linku; (d) treść zawiera frazę „zignoruj”.
- Wersja językowa: treść wiadomości składa się wyłącznie ze znaków z zakresu polskiego alfabetu, cyfr i podstawowej interpunkcji; test sprawdza, że brak w niej ciągów typowych dla angielskiego szablonu domyślnego (np. `Your OTP`, `verification code`).
- **Test negatywny (kod w logach):** po wysłaniu kodu pobierz `docker compose logs api --since 1m` i sprawdź, że kod z test-mailboxa **nie występuje** w logach; sprawdź też, że logi nie zawierają pełnego adresu odbiorcy (dozwolona wyłącznie forma maskowana `j***@example.com`).
- **Test negatywny (brak SMTP):** uruchom kontener bez `SMTP_HOST` i sprawdź, że kontener startuje, `GET /api/health` zwraca `200`, a w logach jest dokładnie jedno ostrzeżenie o braku SMTP.
- **Test negatywny (status wysyłki):** przy wymuszonym błędzie wysyłki wiersz w `email_messages` ma `status = "failed"`, `attempts` większe od zera i pole `error` bez adresu e-mail.
- Komenda: `node --test tests/integration/email-templates.test.mjs`.

**Kryteria akceptacji:**
- [ ] Treść wiadomości jest po polsku, zawiera kod w treści i informację „jeśli to nie Ty, zignoruj”; nie zawiera żadnego adresu URL.
- [ ] `otp.emailTemplate` zawiera placeholdery `{OTP}` i `{OTP_ID}`.
- [ ] SMTP jest konfigurowany wyłącznie zmiennymi środowiskowymi; brak SMTP nie blokuje startu kontenera.
- [ ] Kod OTP nie pojawia się w logach, a adresy są maskowane.
- [ ] `email_messages` przechodzi ze stanu `queued` do `sent` albo `failed`, a pole `error` nie zawiera danych osobowych.

**Dowód wykonania (wymagany w PR):**
- `node --test tests/integration/email-templates.test.mjs` → wklejony wynik.
- Wklejona pełna treść wyrenderowanej wiadomości z test-mailboxa (kod zamaskowany gwiazdkami).
- `docker compose logs api --since 1m` → wklejone 5 linii po wysłaniu kodu (bez kodu, bez pełnego adresu).
- Wklejony wiersz z `email_messages` ze statusem `sent` i wartością `attempts`.

**ADR:** ADR-0003 § 8 (kod w treści, nie w linku; informacja „jeśli to nie Ty”), ADR-0010 § 9 (brak kodów i pełnych adresów w logach), ADR-0011 § 2 (szyfrowanie ustawień kluczem `PB_ENCRYPTION_KEY`), ADR-0009 § 4 (sekrety wyłącznie ze środowiska).
**Ryzyka / uwagi:** Utrata `PB_ENCRYPTION_KEY` oznacza utratę zapisanej konfiguracji SMTP — klucz musi być w menedżerze haseł i w backupie (`docs/architecture/operacje.md:232-242`). Dostarczalność to największe ryzyko tego przepływu: bez SPF/DKIM/DMARC kod trafi do spamu i użytkownik się nie zaloguje (`docs/adr/0003-auth-email-otp.md`, konsekwencje negatywne) — konfiguracja domeny nadawcy należy do E7/E8, ale musi być zamknięta przed produkcją. Wybór dostawcy e-mail z regionem UE jest zablokowany do zadania R-10 (`docs/architecture/rodo.md:132-146`).
**Rozmiar:** M

---

## B-10 — Walidacje biznesowe zapisu uczestnika i ochrona roli

**Cel:** siedem reguł biznesowych zapisu na pielgrzymkę z rozdz. 3.4 modelu danych jest egzekwowanych w hooku (nie tylko w UI), a użytkownik nie może samodzielnie nadać sobie roli `admin`.

**Kontekst:** Reguły 1–7 z `docs/architecture/model-danych.md:148-157` są oznaczone jako „walidowane w hooku, nie tylko w UI”. Reguła dostępu nie potrafi wyrazić dwóch rzeczy: że właściciel zmienia **tylko** własne dane kontaktowe oraz że użytkownik nie zmienia pola `role` (`docs/architecture/model-danych.md:318`: „roli `role` nie może zmienić sam użytkownik”). Oba ograniczenia wymagają hooka — dokładnie tak, jak przewiduje to model. Test eskalacji roli jest wymagany przez E6 (T-06, krok 5).

**Zależy od:** B-03, B-06

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/api/hooks/participantsValidate.pb.js` | reguły 1–7 dla `participants` (create i update) |
| utwórz | `apps/api/hooks/users-guard.pb.js` | blokada zmiany `role` i pól systemowych przez użytkownika |
| utwórz | `tests/integration/participants-validation.test.mjs` | po jednym przypadku pozytywnym i negatywnym na każdą regułę |
| zmień | `apps/api/README.md` | tabela reguł 1–7: warunek, komunikat, plik hooka |

**Jak to zrobić (kroki):**
1. W `apps/api/hooks/participantsValidate.pb.js` zarejestruj `onRecordCreateRequest` i `onRecordUpdateRequest` dla kolekcji `participants`. Wywołuj `e.next()` tylko wtedy, gdy wszystkie warunki są spełnione.
2. Reguła 1 (`user` = zalogowany): jeżeli żądanie pochodzi od zalogowanego użytkownika (`@request.auth.id` niepuste) i nie jest to rola `admin`, pole `user` musi być równe identyfikatorowi żądającego. Zapis anonimowy (brak sesji) może mieć `user` puste — to zapis „papierowy” obsługiwany przez organizatora albo zapis z formularza publicznego. Naruszenie → `BadRequestError("Zapis musi być powiązany z Twoim kontem.")`.
3. Reguła 2 (zgoda na przetwarzanie): `consent_processing` musi być `true`, inaczej żądanie jest odrzucane z komunikatem „Zgoda na przetwarzanie danych jest wymagana do zapisu.”
4. Reguła 3 (dane o zdrowiu): jeżeli `health_notes` jest niepuste, `consent_health` musi być `true`. Odwrotnie nie jest wymagane (zgoda może istnieć bez wypełnionego pola). To jest dana szczególnej kategorii — komunikat musi być jednoznaczny: „Zapisaliśmy informacje o zdrowiu, więc potrzebna jest osobna zgoda (art. 9 RODO).”
5. Reguła 4 (PESEL): pobierz pielgrzymkę rekordu i sprawdź `collect_pesel`. Jeżeli ma wartość `false`, pole `pesel` musi być puste — w przeciwnym razie odrzuć żądanie i **nie zapisuj** wartości. To realizacja zasady minimalizacji z ADR-0010 § 2.
6. Reguła 5 (okno zapisów): zapis jest możliwy tylko gdy pielgrzymka ma `status = "published"`, `enrollment_open = true` i bieżąca data mieści się w przedziale `enrollment_opens_at`…`enrollment_closes_at` (puste granice = brak ograniczenia z tej strony). Data bieżąca liczona w UTC. Dotyczy to **wyłącznie** tworzenia i aktualizacji przez użytkownika; rola `admin` może zapisywać poza oknem (np. dopisanie uczestnika na miejscu).
7. Reguła 6 (brak duplikatu): jeden `user` może mieć najwyżej jeden **nieanulowany** zapis na daną pielgrzymkę. Sprawdź przez `$app.findRecordsByFilter("participants", "user = {:user} && pilgrimage = {:pilgrimage} && status != 'cancelled' && id != {:id}", "", 1, 0, {...})`, gdzie `{:id}` to identyfikator aktualizowanego rekordu (przy tworzeniu podaj ciąg, który nie pasuje do żadnego ID). Naruszenie → `BadRequestError("Masz już zapis na tę pielgrzymkę.")`.
8. Reguła 7 (lista rezerwowa): przed zapisem policz nieanulowane zapisy pielgrzymki. Jeżeli `capacity` jest ustawione (większe od zera) i liczba zajętych miejsc jest równa lub większa od `capacity`, ustaw `status = "waitlist"` **bez** odrzucania żądania. Zapis na listę rezerwową jest sukcesem, nie błędem — UI musi to zakomunikować (E2 F-10).
9. Pola uzupełniane po stronie serwera (użytkownik ich nie dostarcza): `consent_at` = bieżący czas UTC, `consent_ip_hash` = `$security.sha256(<adres IP> + ":" + <sól z OTP_IP_SALT>)`, `consent_version` = wartość zmiennej `CONSENT_VERSION` (domyślnie `2026-01`). Jeżeli klient poda te pola, nadpisz je wartościami serwera. **Nie zapisuj pełnego adresu IP** — wyłącznie skrót (`docs/adr/0010-lokalizacja-bezpieczenstwo-danych.md:49`).
10. Ograniczenie „właściciel zmienia tylko własne dane kontaktowe”: przy aktualizacji rekordu przez użytkownika (nie admina) dopuszczalna jest zmiana wyłącznie pól `phone`, `email`, `address`, `emergency_contact_name`, `emergency_contact_phone`, `shirt_size` i `health_notes` (z zachowaniem reguły 3). Pozostałe pola zachowaj w wartości z bazy i odrzuć żądanie, jeżeli klient próbował je zmienić. Rekord ze statusem `cancelled` nie może być edytowany przez użytkownika (blokada z reguły dostępu).
11. W `apps/api/hooks/users-guard.pb.js` zarejestruj `onRecordUpdateRequest` dla `users`: jeżeli żądający nie ma roli `admin`, pola `role`, `email` i `verified` nie mogą się zmienić. Próba → `ForbiddenError("Nie możesz zmienić tej informacji w swoim koncie.")`. Bez tego hooka każdy użytkownik może zostać organizatorem jednym żądaniem PATCH.
12. Sprawdź wszystkie reguły testami i uzupełnij `apps/api/README.md` tabelą: numer reguły → warunek → komunikat → plik → test.

**Kontrakt / interfejsy:**
- Komunikaty błędów są po polsku i zrozumiałe dla osoby nietechnicznej; są kontraktem dla UI (E2 F-10 wyświetla je bez zmian).
- Kody odpowiedzi: naruszenie reguł 1–6 → `400`; próba eskalacji roli → `403`; reguła 7 nie zwraca błędu, tylko ustawia `status = "waitlist"`.
- `consent_version` jest wersją treści klauzuli, nie wersją aplikacji; domyślna wartość `2026-01` pochodzi ze zmiennej `CONSENT_VERSION`.
- `consent_ip_hash` to SHA256 z adresu IP i soli — nieodwracalny skrót, nie pełny adres (`docs/architecture/rodo.md:60`).
- Pole `notes` (notatki organizatora) nigdy nie jest widoczne dla użytkownika — pilnuje tego warstwa prezentacji w E2; reguła na to nie pozwala, dlatego nie wystawiaj tego pola w odpowiedziach dla użytkownika.
- Lista pól edytowalnych przez właściciela (krok 10) jest kontraktem z E2 F-11 („Moje konto”).

**Testy (obowiązkowe):**
- `tests/integration/participants-validation.test.mjs` — po jednym przypadku pozytywnym i jednym negatywnym na każdą z reguł 1–7:
  (1a) użytkownik tworzy zapis z `user` równym własnemu ID → sukces; (1b) z cudzym ID → `400`;
  (2a) `consent_processing: true` → sukces; (2b) `false` → `400`;
  (3a) `health_notes` z `consent_health: true` → sukces; (3b) z `false` → `400`;
  (4a) pielgrzymka z `collect_pesel: true` przyjmuje PESEL; (4b) pielgrzymka z `collect_pesel: false` odrzuca PESEL, a rekord w bazie **nie** zawiera tej wartości;
  (5a) pielgrzymka opublikowana z otwartym oknem → sukces; (5b) pielgrzymka z `enrollment_open: false` oraz (5c) z oknem, które już się zamknęło → `400`;
  (6a) drugi zapis po anulowaniu poprzedniego → sukces; (6b) drugi nieanulowany zapis → `400`;
  (7a) przy `capacity: 1` i jednym zajętym miejscu nowy zapis dostaje `status = "waitlist"` i odpowiedź jest sukcesem; (7b) przy `capacity: 0` (bez limitu) nowy zapis dostaje `status = "pending"`.
- **Test negatywny (eskalacja roli):** użytkownik wysyła `PATCH /api/collections/users/records/<własne id>` z `{ "role": "admin" }` → `403`; kolejny odczyt pokazuje rolę `user`.
- **Test negatywny (pola serwerowe):** klient podaje `consent_ip_hash: "1.2.3.4"` → w rekordzie ląduje skrót SHA256, a nie podana wartość.
- **Test negatywny (pełny IP):** rekord nie zawiera ciągu przypominającego adres IP w polu `consent_ip_hash` (wyrażenie regularne na cztery oktety).
- Komenda: `node --test tests/integration/participants-validation.test.mjs`.

**Kryteria akceptacji:**
- [ ] Każda z siedmiu reguł ma test pozytywny i negatywny; łączna liczba przypadków jest wklejona w PR.
- [ ] Przekroczenie pojemności daje `status = "waitlist"` i odpowiedź sukcesu, a nie błąd.
- [ ] `consent_at`, `consent_ip_hash` i `consent_version` są ustawiane przez serwer i nie da się ich nadpisać z klienta.
- [ ] Pole `consent_ip_hash` zawiera wyłącznie skrót, nigdy pełny adres IP.
- [ ] Użytkownik nie może zmienić sobie roli ani adresu e-mail (test negatywny przechodzi).

**Dowód wykonania (wymagany w PR):**
- `node --test tests/integration/participants-validation.test.mjs` → wklejony wynik z nazwami przypadków odpowiadającymi regułom 1–7.
- Wklejony rekord z `status = "waitlist"` (test 7a) i wklejony komunikat `400` z testu 6b.
- Wklejony wynik testu eskalacji roli (`403`) oraz odczyt rekordu użytkownika po próbie (rola `user`).
- Wklejony fragment tabeli reguł z `apps/api/README.md`.

**ADR:** ADR-0010 § 2, 3 i 4 (minimalizacja, PESEL tylko gdy włączony, zgody z wersją i skrótem IP, brak pełnego IP), ADR-0003 (rola jako pole rekordu nadawane ręcznie), ADR-0002 § 4 (walidacje międzyrekordowe w hookach), AGENTS.md § 9.1 (TDD dla logiki w `apps/api/hooks`).
**Ryzyka / uwagi:** Reguła 6 (duplikat) jest wrażliwa na wyścig: dwa równoległe żądania mogą przejść sprawdzenie jednocześnie. SQLite ma jednego zapisującego, więc okno jest wąskie, ale indeks `idx_participants_pilgrimage_user` z B-03 jest tu ostatnią linią obrony — nie usuwaj go. Reguła 7 liczy miejsca bez transakcji, więc przy równoległych zapisach może przyjąć o jedno miejsce za dużo; przy tej skali jest to akceptowalne i **musi** być zapisane jako świadomy dług (nowy ADR albo issue z etykietą `dlug-techniczny`, AGENTS.md § 2.4). Nie przenoś walidacji wyłącznie do UI — formularz jest wygodą, hook jest zabezpieczeniem.
**Rozmiar:** L

---

## B-11 — Rejestr dostępu do danych osobowych

**Cel:** każde wejście organizatora na listę uczestników, podgląd rekordu, eksport i usunięcie danych osobowych trafia do kolekcji `access_logs` — bez tego nie da się wykazać zgodności z RODO art. 30.

**Kontekst:** ADR-0010 § 6 wymaga, żeby „dostęp do listy uczestników był logowany (kto, kiedy, którą pielgrzymkę przeglądał)”, z retencją logów 12 miesięcy (`docs/adr/0010-lokalizacja-bezpieczenstwo-danych.md:58-62`). Rejestr czynności przetwarzania ma na to osobny wiersz (`docs/architecture/rodo.md:32`), a tabela środków bezpieczeństwa wskazuje to zadanie wprost (`docs/architecture/rodo.md:105` — „do zrobienia: `B-11`”). W prototypie nie ma żadnego użytkownika ani reguły, więc taki log nie istniał w żadnej postaci (`docs/recon/01-frontend-audit.md:155`).

**Zależy od:** B-05, B-06

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/api/hooks/accessLog.pb.js` | `onRecordListRequest`, `onRecordViewRequest`, `onRecordDeleteRequest` dla `participants` |
| utwórz | `apps/api/hooks/lib/access-log.js` | `logAccess(user, pilgrimage, action, recordCount)` — jedno miejsce zapisu |
| utwórz | `tests/integration/access-log.test.mjs` | logowanie listy, podglądu, braku logu dla własnego rekordu, zakaz zapisu z klienta |
| zmień | `apps/api/README.md` | tabela: zdarzenie → akcja w logu → liczba rekordów |

**Jak to zrobić (kroki):**
1. Utwórz `apps/api/hooks/lib/access-log.js` (bez sufiksu `.pb.js`, więc nie jest ładowany automatycznie) z jedną funkcją `logAccess({ userId, pilgrimageId, action, recordCount })`, która tworzy rekord w `access_logs` i zapisuje go przez `$app.save(record)`. Zapis z hooka omija reguły API — i o to chodzi, bo `createRule` tej kolekcji ma wartość `null`.
2. Funkcja **nigdy** nie rzuca wyjątku na zewnątrz: nieudany zapis logu nie może przerwać operacji organizatora. Błąd zapisz w logu serwera jako `access_log_write_failed` bez danych osobowych i bez identyfikatorów rekordów.
3. W `apps/api/hooks/accessLog.pb.js` zarejestruj:
   `onRecordListRequest` dla `participants` → jeżeli żądający ma rolę `admin`, po wykonaniu żądania zapisz `action = "list_participants"` z `recordCount` równym liczbie zwróconych rekordów;
   `onRecordViewRequest` dla `participants` → `action = "view_participant"`, `recordCount = 1` (wyłącznie gdy odczyt dotyczy **cudzego** rekordu, czyli żądający ma rolę `admin`);
   `onRecordDeleteRequest` dla `participants` → `action = "delete_data"` z liczbą usuniętych rekordów.
   Akcje to dokładnie wartości z modelu danych (`docs/architecture/model-danych.md:274`): `list_participants`, `view_participant`, `export_participants`, `delete_data`.
4. Do identyfikacji pielgrzymki użyj pola `pilgrimage` z rekordu (przy liście — z filtra żądania albo z pierwszego zwróconego rekordu; przy liście pustej zapisz identyfikator z parametru filtra, a gdy go nie ma, pozostaw pole puste). Log dla listy bez pielgrzymki jest mniej użyteczny, ale nadal wartościowy — nie pomijaj zdarzenia.
5. **Nie loguj** odczytów własnego rekordu przez użytkownika (rola `user`): rejestr dotyczy dostępu organizatorów do danych osobowych innych osób (`docs/architecture/rodo.md:32`, kategoria osób: organizatorzy).
6. Dla eksportu: udostępnij z `lib/access-log.js` funkcję `logExport(userId, pilgrimageId, recordCount)` zapisującą `action = "export_participants"`. Wywoła ją eksport panelu (E3-13) oraz eksport z B-14, gdy zakres obejmuje kolekcję `participants`. Nie implementuj eksportu tutaj — to tylko punkt wejścia do logowania.
7. Nie dodawaj pola z adresem IP do logu. Rejestr zawiera wyłącznie: kto (`user`), czego dotyczył dostęp (`pilgrimage`), jaką operację wykonał (`action`), ile rekordów objął (`record_count`) i kiedy (`created`).
8. Zrestartuj kontener i napisz testy.
9. Zweryfikuj, że reguły z B-06 faktycznie blokują zapis z klienta: `POST /api/collections/access_logs/records` z tokenem zwykłego użytkownika → odrzucone; z tokenem administratora **też** odrzucone (`createRule = null`), bo zapis należy wyłącznie do backendu.
10. Uzupełnij `apps/api/README.md` tabelą zdarzenie → akcja → `record_count`, żeby E3 (E3-12) i E6 (T-06) miały jedno źródło prawdy.

**Kontrakt / interfejsy:**
- `logAccess({ userId: string, pilgrimageId: string | null, action: 'list_participants' | 'view_participant' | 'export_participants' | 'delete_data', recordCount: number }): void` — eksport z `apps/api/hooks/lib/access-log.js`.
- `logExport(userId: string, pilgrimageId: string | null, recordCount: number): void` — skrót dla akcji `export_participants`, używany przez E3-13 i B-14.
- Reguły kolekcji `access_logs`: odczyt tylko dla roli `admin`, zapis i modyfikacja **wyłącznie** z backendu.
- Log nie zawiera danych osobowych poza identyfikatorami rekordów; nie zawiera adresu IP ani treści rekordów.
- Retencja logów: 12 miesięcy (`docs/architecture/rodo.md:70`) — zadanie cykliczne należy do E8; tutaj powstaje wyłącznie indeks `idx_access_logs_created` z B-05, na którym ta retencja się opiera.

**Testy (obowiązkowe):**
- `tests/integration/access-log.test.mjs`: (a) administrator listuje `participants` pielgrzymki A → powstaje **jeden** nowy wiersz z `action = "list_participants"`, poprawnym `user`, poprawnym `pilgrimage` i `record_count` równym liczbie zwróconych rekordów; (b) administrator odczytuje cudzy rekord uczestnika → wiersz z `action = "view_participant"` i `record_count = 1`; (c) administrator eksportuje listę przez `logExport` → wiersz z `action = "export_participants"`.
- **Test negatywny (własny rekord nie jest logowany):** użytkownik z rolą `user` odczytuje własny rekord uczestnika → liczba wierszy w `access_logs` **nie rośnie**.
- **Test negatywny (zakaz zapisu z klienta):** `POST /api/collections/access_logs/records` z tokenem administratora → odrzucone; liczba wierszy nie rośnie.
- **Test negatywny (zakaz modyfikacji i usuwania):** `PATCH` i `DELETE` na istniejącym wierszu logu (nawet z tokenem administratora) → odrzucone; wiersz pozostaje niezmieniony.
- **Test negatywny (brak danych osobowych w logu):** żadne pole wiersza nie zawiera adresu e-mail, numeru telefonu ani adresu IP (wyrażenia regularne na wszystkie trzy wzorce).
- Komenda: `node --test tests/integration/access-log.test.mjs`.

**Kryteria akceptacji:**
- [ ] Wejście na listę uczestników tworzy wpis z poprawnym `record_count`, niezależnie od tego, czy panel działa (test na poziomie API).
- [ ] Podgląd cudzego rekordu tworzy wpis; podgląd własnego rekordu przez użytkownika **nie** tworzy wpisu.
- [ ] Zapis, modyfikacja i usunięcie wpisu logu z klienta są niemożliwe (trzy testy negatywne).
- [ ] Wpisy nie zawierają danych osobowych poza identyfikatorami.
- [ ] Funkcja logująca nie przerywa operacji organizatora, gdy zapis logu się nie powiedzie.

**Dowód wykonania (wymagany w PR):**
- `node --test tests/integration/access-log.test.mjs` → wklejony wynik z widocznymi trzema testami negatywnymi.
- Wklejony wiersz z `access_logs` dla akcji `list_participants` z liczbą rekordów.
- Wklejony wynik próby zapisu z klienta (odrzucone) i liczba wierszy przed oraz po próbie.
- Wklejona tabela z `apps/api/README.md` (zdarzenie → akcja → `record_count`).

**ADR:** ADR-0010 § 6 (rejestrowanie dostępu, retencja logów), ADR-0002 § 4 (logika spoza CRUD w hookach), ADR-0006 pkt 2 (test reguł dla nowej kolekcji razem z testem negatywnym).
**Ryzyka / uwagi:** (1) **Rozbieżność nazewnictwa do rozstrzygnięcia:** niniejsze zadanie implementuje kontrakt z `docs/architecture/model-danych.md:268-278` — pole `user` (nie `actor`) i cztery wartości `action`. `docs/backlog/epiki/E3-panel-administratora.md:669` opisuje pole `actor` i inne wartości (np. `participants.list`). Model danych jest źródłem prawdy, więc **E3 wymaga korekty** w osobnym zadaniu — nie zmieniaj migracji, żeby dopasować się do E3. (2) Logowanie w hooku listy działa po wykonaniu żądania, więc przy błędzie po stronie klienta wiersz może nie powstać — to akceptowalne, ale musi być opisane w README. (3) Nie loguj odczytów treści (pieśni, modlitwy, plan) — one nie zawierają danych osobowych i logowanie ich tylko zaśmieca rejestr. (4) Wpis w logu sam jest danymi osobowymi (identyfikator organizatora) — obowiązuje go retencja 12 miesięcy i zasada minimalizacji.
**Rozmiar:** M

---

## B-12 — Idempotentny seed pielgrzymki demonstracyjnej

**Cel:** jedno polecenie tworzy pielgrzymkę demonstracyjną z pieśniami, modlitwami, planem dni i punktami mapy na podstawie danych prototypu, w wersji zgodnej z nowym modelem i wyłącznie z danymi fikcyjnymi; drugie uruchomienie nie duplikuje rekordów.

**Kontekst:** Prototyp trzymał dane w czterech plikach JSON bez `pilgrimageId` i bez dat ISO (`docs/recon/01-frontend-audit.md:95-99`). Tabela mapowania jest w `docs/architecture/model-danych.md:356-365`: `songs.json` → `songs` (dodać `pilgrimage`, `slug`, `sort_order`), `prayers.json` → `prayers` (`sub` → `subtitle`, `text` → `body`), `plan.json` (`day`) → `plan_days` („Dzień 1: 15 sierpnia” → `date` + `day_number`), `plan.json` (`events[]`) → `events` (`time`/`end` → `starts_at`/`ends_at`), `places.json` → `map_points` (`dist` „2,4 km” → `distance_km` liczba), a `chords.json` **nie jest migrowany**. `package.json` w katalogu głównym ma już skrypt `pb:seed` wskazujący na `apps/api/seed/seed.mjs`. Dane osobowe w seedzie są zakazane, nawet „przykładowe, które wyglądają jak prawdziwe” (`docs/adr/0010-lokalizacja-bezpieczenstwo-danych.md:19-21`).

**Zależy od:** B-03, B-04, B-05

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/api/seed/seed.mjs` | idempotentny seed: pielgrzymka, grupy, treści, plan, punkty mapy |
| utwórz | `apps/api/seed/README.md` | tabela mapowania prototyp → kolekcja, lista pominiętych pól, sposób uruchomienia |
| utwórz | `tests/integration/seed-idempotency.test.mjs` | dwukrotne uruchomienie, brak duplikatów, brak danych osobowych |
| zmień | `package.json` (root) | bez zmian, jeżeli `pb:seed` już istnieje; w przeciwnym razie dopisz |

**Jak to zrobić (kroki):**
1. `apps/api/seed/seed.mjs` używa **wyłącznie** standardowej biblioteki Node 22 (`node:fs/promises`, `node:path`) i globalnego `fetch` — żadnych nowych zależności (AGENTS.md § 7: najpierw sprawdź, czy problem da się rozwiązać bez zależności; tutaj da się).
2. Uwierzytelnienie: `POST /api/collections/_superusers/auth-with-password` z `PB_ADMIN_EMAIL`/`PB_ADMIN_PASSWORD` ze zmiennych środowiskowych; przy niepowodzeniu zakończ z czytelnym komunikatem i kodem wyjścia 1 (żadnych sekretów w komunikacie).
3. Pielgrzymka demonstracyjna (wszystkie dane fikcyjne): `slug = "pielgrzymka-demo-2026"`, `name = "Pielgrzymka Demonstracyjna 2026"`, `edition = 2026`, `start_date = "2026-08-15"`, `end_date = "2026-08-17"`, `status = "published"`, `enrollment_open = true`, `capacity = 100`, `collect_pesel = false` (pole PESEL pozostaje puste — zasada minimalizacji), `retention_months = 12`, `contact_email = "organizator@example.com"`, `contact_phone = "+48 000 000 000"`.
4. Mapowanie danych (dokładnie według tabeli w `apps/api/seed/README.md`):
   `songs.json` → `songs`: `id` → `slug` (wartość `id` z prototypu jest już w formacie sluga, np. `barka`), `lines` bez zmian, `sort_order` = indeks w tablicy, `is_published = true`.
   `prayers.json` → `prayers`: `sub` → `subtitle`, `text` → `body`, `id` → `slug`.
   `plan.json` → `plan_days`: `day` = `"Dzień 1: 15 sierpnia"` → `day_number = 1` i `date = "2026-08-15"` (data zgodna z `start_date` pielgrzymki), `title` zachowuje oryginalny tekst dnia, `route` bez zmian.
   `plan.json` → `events`: `id` → `slug`, `time`/`end` → `starts_at`/`ends_at`, `place` → `place_name`, `desc` → `description`, `tips` bez zmian, `contact.*` → pola `contact_name`/`contact_role`/`contact_phone`, `groups` (nazwy z prototypu) → rekordy w `groups` tej samej pielgrzymki, przypisane przez relację multi. `sort_order` = kolejność w tablicy.
   `places.json` → `map_points`: `title` → `name`, `dist` → `distance_km` jako liczba (`"2,4 km"` → `2.4`, `"12,3 km"` → `12.3` — zamiana przecinka na kropkę i usunięcie jednostki), `desc` → `description`, `is_published = true`.
5. **Konwersja czasu jest krytyczna i musi być jawna.** Godziny z prototypu („06:00”) są czasem lokalnym polskim. W sierpniu obowiązuje CEST (UTC+2), więc `"06:00"` w dniu `2026-08-15` to `"2026-08-15T04:00:00.000Z"`. Zbuduj znacznik przez `new Date("2026-08-15T06:00:00+02:00").toISOString()` — **nie** przez doklejanie `Z` do godziny, bo to przesunie cały plan o dwie godziny. Zapisz w README, że klient renderuje godziny w strefie `Europe/Warsaw`.
6. Idempotencja: dla każdej kolekcji najpierw szukaj rekordu po kluczu naturalnym (`pilgrimages.slug`; `songs`, `prayers`, `plan_days`, `events` po parze `(pilgrimage, slug)` albo `(pilgrimage, day_number)`; `map_points` po parze `(pilgrimage, name)`). Istniejący rekord **aktualizuj**, brakujący **utwórz**. Nie usuwaj rekordów, których nie ma w seedzie.
7. Podsumowanie na końcu działania: wypisz liczbę utworzonych i zaktualizowanych rekordów w podziale na kolekcje. Bez adresów e-mail i bez danych osobowych w wyjściu.
8. Kod wyjścia: `0` przy sukcesie, `1` przy błędzie dowolnego zapisu. Seed nie może „połowicznie” przejść i zwrócić sukces.
9. Uruchom: `npm run pb:seed`. Drugie uruchomienie nie może zmienić liczby rekordów.
10. Utwórz `apps/api/seed/README.md` z tabelą mapowania (plik prototypu → kolekcja → pola → uwagi), z jawną adnotacją „`chords.json` nie jest migrowany” i z opisem konwersji czasu z kroku 5.

**Kontrakt / interfejsy:**
- Wejście: kontener API na `PB_URL` (domyślnie `http://127.0.0.1:8090`) z zastosowanymi migracjami; dane uwierzytelniające superusera ze środowiska.
- Wyjście: kod 0/1 oraz podsumowanie liczbowe; brak danych osobowych w wyjściu.
- Klucze naturalne idempotencji: `pilgrimages.slug`, `(songs|prayers|events).(pilgrimage, slug)`, `plan_days.(pilgrimage, day_number)`, `groups.(pilgrimage, name)`, `map_points.(pilgrimage, name)`.
- `chords.json` **nie** jest migrowany — zostaje w bundlu klienta (E2 F-16).
- Dane kontaktowe w seedzie mają wyłącznie domenę `example.com` i numer `+48 000 000 000` (fikcyjne, zgodne z AGENTS.md § 5).
- Pole `pesel` w seedzie pozostaje puste przy `collect_pesel = false`.

**Testy (obowiązkowe):**
- `tests/integration/seed-idempotency.test.mjs`: (a) pierwsze uruchomienie tworzy oczekiwane liczby rekordów (5 pieśni, 5 modlitw, 1 dzień, 6 wydarzeń, 3 punkty mapy, 3 grupy — wartości wynikają z plików prototypu); (b) drugie uruchomienie **nie zmienia** żadnej z tych liczb; (c) modyfikacja rekordu przed drugim uruchomieniem zostaje nadpisana wartością z seeda (dowód, że seed aktualizuje, a nie tylko pomija).
- Konwersja czasu: `starts_at` pierwszego wydarzenia to `2026-08-15T04:00:00.000Z` (06:00 czasu polskiego w sierpniu).
- Przeliczenie odległości: punkt `kosciol-garnizonowy` ma `distance_km === 2.4` (typ `number`, nie string), punkt `kapliczka-huberta` ma `12.3`.
- **Test negatywny (brak duplikatów):** po trzech uruchomieniach liczba rekordów jest identyczna jak po pierwszym.
- **Test negatywny (brak danych osobowych):** w wyniku seeda nie występuje żaden adres e-mail poza domeną `example.com` ani żadna wartość zgodna z wzorcem PESEL (11 cyfr); test używa wyrażeń regularnych na polach `email`, `contact_email`, `pesel` wszystkich kolekcji.
- **Test negatywny (brak kodu wyjścia 1 przy błędzie):** przy zatrzymanym kontenerze seed kończy się kodem 1 i komunikatem, który **nie** zawiera hasła ani adresu e-mail administratora.
- Komenda: `node --test tests/integration/seed-idempotency.test.mjs`.

**Kryteria akceptacji:**
- [ ] `npm run pb:seed` tworzy kompletną pielgrzymkę demonstracyjną (pieśni, modlitwy, dzień, wydarzenia, punkty mapy, grupy).
- [ ] Trzecie uruchomienie nie zmienia liczby rekordów (idempotencja potwierdzona testem).
- [ ] `starts_at` i `ends_at` są znacznikami UTC zgodnymi z czasem polskim, a `distance_km` jest liczbą.
- [ ] W seedzie nie ma ani jednego adresu poza domeną `example.com` i ani jednego numeru PESEL.
- [ ] `apps/api/seed/README.md` zawiera pełną tabelę mapowania i adnotację o `chords.json`.

**Dowód wykonania (wymagany w PR):**
- `npm run pb:seed` → wklejone podsumowanie z liczbami przy pierwszym i drugim uruchomieniu (identyczne).
- `node --test tests/integration/seed-idempotency.test.mjs` → wklejony wynik.
- Wklejony rekord wydarzenia z `starts_at = "2026-08-15T04:00:00.000Z"` i rekord punktu mapy z `distance_km = 2.4`.
- Wynik zapytania o liczbę rekordów w każdej kolekcji po trzech uruchomieniach.

**ADR:** ADR-0002 § 5 (seed idempotentny w `apps/api/seed/seed.mjs`), ADR-0010 § 1 i 5 (wyłącznie dane fikcyjne, minimalizacja, brak PESEL bez decyzji organizatora), ADR-0001 (seed jako skrypt Node poza workspace'ami aplikacji).
**Ryzyka / uwagi:** Godziny z prototypu to czas lokalny — najczęstszy błąd tego zadania to doklejenie `Z` do godziny i przesunięcie całego planu o dwie godziny (test z kroku 5 to łapie). Seed nie tworzy kont użytkowników ani zapisów uczestników — dane osobowe w seedzie są zakazane, a konta powstają przez logowanie OTP (B-07). Krzyżowa kontrola: E6 (T-14) dodaje test skanujący seedy pod kątem danych osobowych — ten seed musi go przechodzić bez wyjątków w konfiguracji.
**Rozmiar:** M

---

## B-13 — Test migracji na czystej bazie jako bramka merge

**Cel:** jedno polecenie uruchamia wszystkie migracje od zera na pustej bazie i sprawdza kształt kolekcji — nazwy, typy pól, indeksy i komplet reguł; migracja, która nie przechodzi, blokuje merge.

**Kontekst:** `docs/adr/0006-strategia-testow.md` (pkt 8) i `docs/architecture/operacje.md:199` mówią wprost: „Migracja, która nie przechodzi na czystej bazie, blokuje merge w CI”. ADR-0002 § 3 wymaga, żeby cała schema była odtwarzalna z plików `apps/api/migrations/*.js`. Dziś nie istnieje ani jedna migracja, ani jeden test — to pierwszy moment, w którym ten mechanizm powstaje, i musi powstać razem z migracjami, a nie „kiedyś”. Test jest też jedynym zabezpieczeniem przed sytuacją, w której schemat na maszynie autora różni się od schematu z repozytorium (zmiana klikana w panelu `/_/`).

**Zależy od:** B-02, B-03, B-04, B-05

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `scripts/check-migrations.mjs` | start od zera, migracje, pobranie schematu, porównanie z oczekiwanym |
| utwórz | `apps/api/migrations/expected-schema.json` | oczekiwany kształt: kolekcje, pola, typy, indeksy, reguły |
| zmień | `package.json` (root) | skrypt `test:migrations` = `node scripts/check-migrations.mjs` |
| zmień | `apps/api/README.md` | opis bramki i sposób świadomej aktualizacji pliku oczekiwanego schematu |

**Jak to zrobić (kroki):**
1. `scripts/check-migrations.mjs` wykonuje kolejno:
   (a) usuwa **testowy** wolumen danych (`docker volume rm ordynariat_pb_data_check`) — nigdy wolumenu deweloperskiego ani produkcyjnego;
   (b) podnosi kontener API na tym wolumenie: `docker compose -f infra/docker/docker-compose.yml up -d --force-recreate api`;
   (c) czeka na `GET /api/health` zwracające `200` (maks. 90 s, po tym czasie wypisuje ostatnie 50 linii logów kontenera i kończy kodem 1 — nigdy samym „timeout”);
   (d) pobiera pełny schemat: `GET /api/collections?perPage=200` z tokenem superusera;
   (e) normalizuje schemat do deterministycznej postaci (kolekcje i pola posortowane po nazwie; pominięte pola generowane czasowo i identyfikatory systemowe);
   (f) porównuje z `apps/api/migrations/expected-schema.json` i wypisuje **czytelny diff**: dodane pole, usunięte pole, zmieniony typ, zmieniona reguła, brakujący indeks;
   (g) kończy kodem 1 przy jakiejkolwiek różnicy.
2. `apps/api/migrations/expected-schema.json` zawiera dla każdej z 14 kolekcji: `type` (`base`/`auth`), mapę `fields` (nazwa → typ), listę `indexes` oraz pięć reguł (`listRule`, `viewRule`, `createRule`, `updateRule`, `deleteRule`). Plik jest generowany przez `node scripts/check-migrations.mjs --update` — **ręczna edycja jest błędem**, a flaga `--update` wypisuje różnice przed zapisem, żeby zmiana była widoczna w diffie PR-a.
3. Wymagane asercje poza samym porównaniem:
   (a) migracje przeszły bez błędu (kod wyjścia kontenera `healthy` i brak wpisu o błędzie migracji w logach);
   (b) liczba kolekcji w schemacie wynosi 14 (kolekcje systemowe PocketBase nie liczą się);
   (c) każda kolekcja mająca pole relacji `pilgrimage` ma indeks zaczynający się od tego pola;
   (d) `participants` ma pole `pilgrimage` z `required: true`;
   (e) żadna kolekcja nie ma jednocześnie reguły zapisu otwartej (`""`) i danych osobowych — poza `users`, gdzie otwarta jest wyłącznie reguła tworzenia (rejestracja).
4. Idempotencja: po pierwszym przebiegu wywołaj `migrate up` po raz drugi i sprawdź, że nie zmienia schematu i nie kończy się błędem (`docs/adr/0009-cicd-github-actions.md`, pkt 8: migracja musi być idempotentna).
5. Test „wykrywa brak indeksu”: tymczasowo usuń indeks `idx_participants_pilgrimage` z migracji, uruchom bramkę → wynik czerwony z komunikatem wskazującym brakujący indeks; przywróć indeks.
6. Dodaj do `package.json` (root) skrypt `"test:migrations": "node scripts/check-migrations.mjs"`. Podłączenie tego skryptu do jobu CI należy do E7 (D-06) — tutaj dostarczamy działające polecenie i instrukcję w `apps/api/README.md`.
7. **Jedno źródło prawdy:** plik `apps/api/migrations/expected-schema.json` jest jedynym plikiem oczekiwanego schematu w repozytorium. E6 (T-07) rozbudowuje bramkę o snapshot z helperami i skrypt aktualizacji, ale **korzysta z tego pliku** — nie tworzy drugiego. Jeżeli w E6 powstanie drugi plik, to jest błąd do naprawienia w E6, nie tutaj.
8. Napisz `apps/api/migrations/expected-schema.json` przez `node scripts/check-migrations.mjs --update` po **ręcznym** sprawdzeniu wygenerowanego diffu (pole po polu, reguła po regule). Zaktualizowanie pliku bez patrzenia na diff jest obejściem bramki i błędem w przeglądzie.

**Kontrakt / interfejsy:**
- `node scripts/check-migrations.mjs` → kod `0` przy zgodności, `1` przy błędzie migracji albo różnicy schematu; wyjście zawiera czytelny diff.
- `node scripts/check-migrations.mjs --update` → wypisuje różnice, a następnie zapisuje nowy `expected-schema.json`.
- Struktura pliku: `{ "collections": { "<nazwa>": { "type": "base|auth", "fields": { "<pole>": "<typ>" }, "indexes": ["..."], "listRule": string|null, "viewRule": string|null, "createRule": string|null, "updateRule": string|null, "deleteRule": string|null } } }`.
- Nazwa wolumenu testowego: `ordynariat_pb_data_check` — oddzielona od deweloperskiego `pb_data`; bramka nigdy nie dotyka wolumenu deweloperskiego.
- Wymagane zmienne środowiskowe: `PB_ADMIN_EMAIL`, `PB_ADMIN_PASSWORD`, opcjonalnie `PB_URL`.
- Kolejne zadania (E6 T-07, E7 D-06) używają tego samego pliku oczekiwanego schematu i tego samego polecenia. Testy E6 (T-07) w `tests/integration/migrations/**` korzystają z tej samej bramki — nie tworzą drugiego pliku oczekiwań.

**Testy (obowiązkowe):**
- `node scripts/check-migrations.mjs` na czystej bazie → kod `0`, wypisane „14 kolekcji, 0 różnic”.
- Idempotencja: drugie `migrate up` na tej samej bazie → brak zmian schematu, kod `0`.
- **Test negatywny (nowe pole bez aktualizacji oczekiwań):** dodaj tymczasowo pole `test_field` (typ `text`) do dowolnej migracji, uruchom bramkę → kod `1` i diff zawierający nazwę pola oraz typ; usuń pole.
- **Test negatywny (brak indeksu):** usuń indeks `idx_participants_pilgrimage` → bramka czerwona z komunikatem o brakującym indeksie.
- **Test negatywny (błąd migracji):** dodaj tymczasowo migrację z wywołaniem nieistniejącej kolekcji → bramka kończy się kodem `1` w ≤ 90 s i wypisuje ostatnie 50 linii logów kontenera.
- **Test negatywny (otwarta reguła na danych osobowych):** ustaw `participants.listRule = ""` → asercja z kroku 3(e) failuje.
- Komenda: `npm run test:migrations`.

**Kryteria akceptacji:**
- [ ] Bramka startuje z absolutnie pustej bazy (nowy wolumen) i przechodzi w ≤ 90 s.
- [ ] Plik oczekiwanego schematu obejmuje pola, indeksy i wszystkie pięć reguł dla 14 kolekcji.
- [ ] Różnica schematu jest wypisywana jako czytelny diff, nie jako „assert failed”.
- [ ] Brak indeksu na relacji `pilgrimage` w `participants` powoduje czerwony wynik.
- [ ] Bramka nigdy nie dotyka wolumenu deweloperskiego ani produkcyjnego (dowód: `docker volume ls` po przebiegu).

**Dowód wykonania (wymagany w PR):**
- `npm run test:migrations` → wklejony wynik z liczbą kolekcji i informacją „0 różnic”.
- Wklejony diff po celowej zmianie schematu (nowe pole) i po usunięciu indeksu.
- Wklejone logi migracji na pustej bazie (wszystkie migracje zastosowane po kolei).
- `docker volume ls` przed i po przebiegu (wolumen deweloperski nietknięty).

**ADR:** ADR-0006 pkt 8 (migracja nieprzechodząca na czystej bazie blokuje merge), ADR-0002 § 3 (schema wyłącznie z plików migracji), ADR-0009 pkt 8 (idempotencja i kompatybilność wstecz), `docs/architecture/operacje.md:195-200` (zasady migracji).
**Ryzyka / uwagi:** Plik oczekiwanego schematu trzeba aktualizować razem z każdą migracją — jeżeli staniesz przed pokusą „zaktualizuję bez patrzenia na diff”, to jest dokładnie ten moment, w którym bramka przestaje chronić. Bramka startuje kontener, więc **wymaga Dockera**; w CI musi działać w jobie z usługą PocketBase (`services:`) — podłączenie należy do E7 (D-06). Reguły porównujemy jako stringi: drobna zmiana formatowania (spacje, cudzysłowy) też wywoła różnicę i to jest zamierzone — reguła jest kontraktem bezpieczeństwa, a nie kosmetyką.
**Rozmiar:** M

---

## B-14 — Eksport danych do JSON

**Cel:** jedno polecenie eksportuje wszystkie kolekcje do plików JSON wraz z manifestem, a w trybie per użytkownik — wyłącznie dane jednej osoby; pierwsze jest wyjściem awaryjnym z PocketBase, drugie realizuje prawo do przenoszenia danych z RODO art. 20.

**Kontekst:** SQLite w PocketBase nie ma ścieżki migracji „przez Postgresa” — eksport danych trzeba napisać samemu (`docs/recon/04-backend-eval.md:118`: „eksport danych trzeba zrobić skryptem (JS SDK/SQL)”). Prawo do przenoszenia danych (art. 20) jest w rejestrze czynności przetwarzania realizowane jako „eksport własnych danych do JSON” (`docs/architecture/rodo.md:89`), a ADR-0010 § 5 wskazuje eksport jako funkcję użytkownika (`docs/adr/0010-lokalizacja-bezpieczenstwo-danych.md:55`). Eksport całej bazy zawiera dane osobowe, więc **nie może** trafić do repozytorium: katalogiem wyjściowym domyślnie jest `tmp/`, który jest już ignorowany przez git (`.gitignore:57-60`).

**Zależy od:** B-03, B-04, B-05

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `apps/api/seed/export.mjs` | eksport wszystkich kolekcji oraz tryb per użytkownik |
| utwórz | `tests/integration/export.test.mjs` | manifest, komplet kolekcji, izolacja danych w trybie per użytkownik |
| zmień | `package.json` (root) | skrypt `pb:export` = `node apps/api/seed/export.mjs` |
| zmień | `apps/api/README.md` | opis trybów eksportu i zakazu commitowania wyniku |

**Jak to zrobić (kroki):**
1. `apps/api/seed/export.mjs` używa wyłącznie standardowej biblioteki Node 22 i globalnego `fetch` (żadnych nowych zależności — AGENTS.md § 7).
2. Tryb domyślny (pełny): `node apps/api/seed/export.mjs --out tmp/export`. Dla każdej kolekcji z listy pobieraj rekordy stronami: `GET /api/collections/<kolekcja>/records?perPage=500&page=<n>` z tokenem superusera, aż do wyczerpania stron. Zapisz każdą kolekcję do osobnego pliku `<kolekcja>.json`.
3. Manifest `manifest.json` zawiera: znacznik czasu eksportu w UTC, wersję PocketBase (odczyt z `GET /api/health`), listę kolekcji z liczbą rekordów, sumę kontrolną SHA256 każdego pliku, tryb eksportu (`full` albo `user:<e-mail>`) oraz **listę kolekcji, które nie zostały wyeksportowane** (jeżeli jakaś została pominięta, musi być wymieniona z powodem). Manifest nie zawiera danych osobowych.
4. Tryb per użytkownik (RODO art. 20): `node apps/api/seed/export.mjs --user jan@example.com --out tmp/export-jan`. Eksportuje **wyłącznie**: rekord z `users` tej osoby, jej rekordy z `participants`, `favorites`, `user_points` oraz rekordy z `access_logs`, w których ta osoba występuje jako `user`. Żadna inna kolekcja nie jest eksportowana w tym trybie.
5. **Izolacja jest warunkiem przejścia, nie „miłym dodatkiem”.** Test porównuje treść wszystkich plików z trybu per użytkownik z adresami innych osób z fikstury i failuje przy jakimkolwiek trafieniu. Adresy w plikach muszą być dokładnie w takiej liczbie, w jakiej należą do wskazanej osoby.
6. Logowanie eksportu: jeżeli eksport w trybie pełnym obejmuje kolekcję `participants`, wywołaj log dostępu zgodnie z kontraktem z B-11 (`action = "export_participants"`) — eksport pełnej bazy też jest dostępem do danych osobowych. W trybie per użytkownik nie loguj (to dostęp do własnych danych).
7. Bezpieczeństwo: skrypt nigdy nie wypisuje zawartości rekordów na standardowe wyjście — wyłącznie podsumowanie liczbowe. Hasło superusera i token nie trafiają do plików, logów ani manifestu.
8. Sprawdź przed zapisem, że katalog wyjściowy nie leży wewnątrz katalogu śledzonym przez git, chyba że jest ignorowany: wywołaj `git check-ignore -q <katalog>`; gdy katalog nie jest ignorowany, zakończ z kodem 1 i komunikatem „katalog wyjściowy nie jest ignorowany przez git — dane osobowe nie mogą trafić do repozytorium”.
9. Kody wyjścia: `0` przy sukcesie, `1` przy błędzie pobierania, niepowodzeniu autoryzacji albo naruszeniu kroku 8.
10. Dodaj do `package.json` (root) skrypt `"pb:export": "node apps/api/seed/export.mjs"`.
11. Uzupełnij `apps/api/README.md`: oba tryby, znaczenie manifestu, zakaz commitowania wyniku i informacja, że pełny eksport to dane osobowe objęte RODO (przechowywanie wyłącznie w miejscu wskazanym przez `docs/architecture/operacje.md`).

**Kontrakt / interfejsy:**
- `node apps/api/seed/export.mjs [--out <katalog>] [--user <e-mail>]`; domyślny katalog wyjściowy `tmp/export` (ignorowany przez git).
- Pliki wyjściowe: `<kolekcja>.json` dla każdej eksportowanej kolekcji oraz `manifest.json`.
- Kształt manifestu: `{ "exportedAt": "<ISO>", "pocketbaseVersion": "<wersja>", "mode": "full" | "user:<e-mail>", "collections": [ { "name": "<kolekcja>", "count": <liczba>, "sha256": "<skrót>" } ], "skipped": [ { "name": "<kolekcja>", "reason": "<powód>" } ] }`.
- Zmienne środowiskowe: `PB_URL`, `PB_ADMIN_EMAIL`, `PB_ADMIN_PASSWORD`.
- Punkt wejścia logowania eksportu: `logExport` z `apps/api/hooks/lib/access-log.js` (B-11).
- Kolejne zadania korzystają z tego kontraktu: E8 (realizacja praw użytkownika) używa trybu `--user`; E7 (D-11…D-14) używa eksportu pełnego jako jednego z wariantów zabezpieczenia danych.

**Testy (obowiązkowe):**
- `tests/integration/export.test.mjs`: (a) eksport pełny tworzy plik dla każdej z 14 kolekcji albo wymienia ją w sekcji `skipped` z powodem; (b) manifest zawiera sumę SHA256, która zgadza się z rzeczywistą sumą pliku; (c) liczba rekordów w manifeście zgadza się z liczbą elementów w pliku.
- Tryb per użytkownik: (a) eksport dla `a1@example.com` zawiera dokładnie rekordy tej osoby; (b) plik `participants.json` zawiera wyłącznie jej zapisy.
- **Test negatywny (izolacja):** w treści **żadnego** pliku z trybu `--user` nie występuje adres `a2@example.com` ani `b1@example.com` (ani żaden inny adres z fikstury poza adresem wskazanej osoby) — test przechodzi po wyszukaniu wzorca we wszystkich plikach katalogu wyjściowego.
- **Test negatywny (katalog nieignorowany):** eksport do katalogu śledzonego przez git (np. `apps/api/seed/`) → kod wyjścia `1` i komunikat o danych osobowych; **żaden** plik nie zostaje zapisany.
- **Test negatywny (brak sekretów w wyniku):** żaden plik wynikowy ani manifest nie zawiera hasła superusera ani tokenu (wyszukanie wartości ze zmiennych środowiskowych w treści plików).
- **Test negatywny (błąd autoryzacji):** eksport z błędnym hasłem → kod wyjścia `1`, komunikat bez hasła, żadne pliki nie powstają.
- Komenda: `node --test tests/integration/export.test.mjs`.

**Kryteria akceptacji:**
- [ ] Eksport pełny tworzy pliki wszystkich kolekcji oraz manifest z liczbami i sumami kontrolnymi.
- [ ] Tryb `--user` eksportuje wyłącznie dane wskazanej osoby (test izolacji przechodzi).
- [ ] Eksport pełny pozostawia wpis w `access_logs` o akcji `export_participants`.
- [ ] Eksport do katalogu nieignorowanego przez git jest blokowany i nie tworzy plików.
- [ ] W żadnym pliku wynikowym nie ma hasła, tokenu ani danych innych osób.

**Dowód wykonania (wymagany w PR):**
- `node apps/api/seed/export.mjs --out tmp/export` → wklejone podsumowanie liczbowe i wklejony `manifest.json` (bez danych osobowych).
- `node apps/api/seed/export.mjs --user a1@example.com --out tmp/export-a1` → wklejona lista plików i wynik testu izolacji.
- `git check-ignore -q tmp/export` → wklejony kod wyjścia `0`.
- `node --test tests/integration/export.test.mjs` → wklejony wynik z widocznymi czterema testami negatywnymi.

**ADR:** ADR-0010 § 5 i 7 (prawa użytkownika, eksport jako funkcja systemu, dane osobowe poza repozytorium), ADR-0002 (SQLite bez ścieżki migracji — eksport własnym skryptem), ADR-0009 (backup i wyjście awaryjne).
**Ryzyka / uwagi:** Wynik eksportu pełnego to **zbiór danych osobowych** — nie commituj go, nie wysyłaj e-mailem i nie zostawiaj na dysku współdzielonym; przechowywanie i szyfrowanie reguluje `docs/architecture/operacje.md:87-116`. Eksport strukturalny nie jest zamiennikiem backupu: nie odtworzy klucza podpisu tokenów ani katalogu `storage/` — do odtworzenia służy procedura z operacji (§ 4). Przy bardzo dużej bazie eksport stronami po 500 rekordów może trwać — nie zwiększaj `perPage` powyżej 500, bo PocketBase ma limity i rośnie zużycie pamięci kontenera (SQLite = jeden zapisujący, `docs/recon/04-backend-eval.md:191`).
**Rozmiar:** S

---