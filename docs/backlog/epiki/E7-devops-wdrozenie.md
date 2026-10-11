# E7 — DevOps i wdrożenie

- **Cel epiku:** uruchomić cały system jednym `docker compose up` (lokalnie i na produkcji), z bramką CI na GitHub Actions, wdrożeniem na tag z backupem i smoke testem, rollbackiem przez tag obrazu oraz backupem szyfrowanym i monitoringiem.
- **Wartość dla użytkownika:** organizator dostaje stabilną aplikację, którą można wdrożyć i wycofać bez utraty danych uczestników, a pielgrzym — działającą wersję bez przerw.
- **Zależne epiki:** wymaga E2, E3 i E6 (obrazy aplikacji i testy); E8 korzysta z tego epiku (R-06 nagłówki w Caddy, R-12 rotacja sekretów); E9 dokumentuje go (N-01, N-06). Wdrożenie musi działać przed E5.
- **Definicja ukończenia epiku (DoD):**
  - [ ] `docker compose -f infra/docker/docker-compose.yml up -d --build` podnosi `api`, `web`, `admin` i `caddy`; `http://localhost:8080` i `http://localhost:8080/admin/` działają, `/healthz` zwraca 200.
  - [ ] CI uruchamia wszystkie joby z ADR-0009 pkt 1; merge do `master` wymaga zielonego CI i PR (D-08).
  - [ ] Wdrożenie tagu `v*` wykonuje backup, `pull`, `up -d` i smoke test; niepowodzenie smoke testu powoduje automatyczny rollback (D-09).
  - [ ] Backup jest szyfrowany, ma retencję 7/4/12 i przetestowane odtworzenie na osobnym środowisku (D-15).
  - [ ] `docs/architecture/operacje.md` zawiera procedury: wdrożenie, rollback, backup, odtworzenie, restart, incydent — każda z dokładnymi komendami.

## Podsumowanie zadań

| ID | Zadanie | Zależy od | Rozmiar | Pliki (główne) |
| --- | --- | --- | --- | --- |
| D-01 | docker-compose: `api`, `web`, `admin`, `caddy` z wolumenami, healthcheckami i limitami | F-01, E3-01 | L | `infra/docker/docker-compose.yml` |
| D-02 | Dockerfile API: PocketBase 0.40.5 z pinem i weryfikacją sumy SHA256 | D-01 | M | `infra/docker/api.Dockerfile`, `apps/api/entrypoint.sh` |
| D-03 | Dockerfile web i admin: wieloetapowe buildy na `nginx:alpine` (pin) | D-01, F-01, E3-01 | M | `infra/docker/web.Dockerfile`, `infra/docker/admin.Dockerfile` |
| D-04 | Caddyfile: HTTPS, fallback SPA dla obu aplikacji i blokada `/_/` | D-01 | M | `infra/caddy/Caddyfile` |
| D-05 | Budżety wydajnościowe i job `lighthouse` w CI jako bramka | D-01, T-01 | M | `.github/workflows/ci.yml`, `tests/lighthouse/**` |
| D-06 | Workflow CI: lint, typecheck, test jednostkowy, build, build obrazów | D-05, T-01 | L | `.github/workflows/ci.yml` |
| D-07 | Joby integracyjne i E2E w CI (PocketBase jako service) | D-06, T-02, T-10 | M | `.github/workflows/ci.yml` |
| D-08 | Ochrona gałęzi `master`: wymagany PR i wymagane checki | D-06 | S | `.github/CODEOWNERS`, `docs/architecture/operacje.md` |
| D-09 | Szablon PR i konwencja commitów egzekwowana w CI | D-06 | S | `.github/pull_request_template.md`, `.github/workflows/ci.yml` |
| D-10 | Deploy na tag: backup przed, smoke test po | D-02, D-03, D-12, D-15 | L | `.github/workflows/deploy.yml`, `infra/scripts/smoke.sh` |
| D-11 | Rollback przez tag obrazu | D-10 | M | `infra/scripts/rollback.sh` |
| D-12 | Publikacja obrazów do `ghcr.io` (tagi `sha-*` i wersja) | D-02, D-03 | M | `.github/workflows/release.yml` |
| D-13 | Środowisko staging | D-10 | M | `infra/docker/docker-compose.staging.yml` |
| D-14 | Migracje automatyczne i idempotentne przy starcie kontenera | D-02 | M | `apps/api/entrypoint.sh` |
| D-15 | Skrypt backupu: Backups API, `sqlite3 .backup` i `rsync storage/` | D-01, D-14 | L | `infra/scripts/backup.sh` |
| D-16 | Szyfrowanie i retencja backupów (age, 7 dni / 4 tygodnie / 12 miesięcy) | D-15 | M | `infra/scripts/backup.sh`, `infra/scripts/restore.sh` |
| D-17 | Kwartalny test odtworzenia backupu oraz Dependabot, CodeQL i skanowanie sekretów | D-16, D-06 | L | `infra/scripts/restore-test.sh`, `.github/dependabot.yml` |
| D-18 | Monitoring, alerty i runbook oraz cykliczny przegląd wydań PocketBase | D-10, D-15 | M | `docs/architecture/operacje.md`, `.github/workflows/pocketbase-watch.yml` |

---

## D-01 — docker-compose: `api`, `web`, `admin`, `caddy` z wolumenami, healthcheckami i limitami

**Cel:** jeden plik `docker-compose.yml` podnosi cały system: PocketBase z trwałym wolumenem, dwie aplikacje statyczne, reverse proxy z HTTPS oraz sieć wewnętrzną, healthchecki, limity pamięci i polityki restartu.

**Kontekst:** ADR-0009 pkt 6 wymienia dokładnie te usługi i wymagania; ADR-0002 pkt 2 wskazuje katalog `/pb/pb_data` jako nazwany wolumen, który zawiera bazę, logi, backupy i klucz podpisu tokenów — dlatego nie może trafić do gita i musi być objęty backupem. Dziś katalog `infra/docker/` zawiera wyłącznie `.gitkeep`, a `package.json` w korzeniu ma już skrypty `docker:up`, `docker:down`, `docker:logs` wskazujące na tę ścieżkę.

**Zależy od:** F-01, E3-01

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `infra/docker/docker-compose.yml` | cztery usługi, sieć, wolumeny, healthchecki, limity, restart |
| utwórz | `infra/docker/docker-compose.override.yml` | wariant deweloperski: porty na hosta, montaż kodu, `TZ` |
| zmień | `.env.example` | sekcje: `APP_DOMAIN`, `PB_VERSION`, `PB_PORT`, `TZ=UTC`, `PB_ADMIN_*`, `SMTP_*`, `MAIL_*`, `CADDY_EMAIL`, `VITE_BASE_PATH` |
| utwórz | `infra/docker/README.md` | opis usług, portów i miejsc wolumenów |

**Jak to zrobić (kroki):**
1. Usługi: `api` (build z `api.Dockerfile`, wolumen `pb_data:/pb/pb_data`, port `8090` tylko w override), `web` i `admin` (obrazy z `web.Dockerfile`/`admin.Dockerfile`, bez portów na zewnątrz w produkcji), `caddy` (porty `80:80` i `443:443`, montaż `Caddyfile` oraz wolumenów na certyfikaty i pliki statyczne obu aplikacji).
2. Sieć: jedna sieć wewnętrzna `ordynariat`; w produkcji żadna usługa poza `caddy` nie publikuje portów. `caddy` serwuje pliki obu aplikacji z wolumenów tylko do odczytu (albo z własnego obrazu — wybierz jedno i opisz w `README.md`).
3. Healthchecki: `api` na `/api/health` (interwał 30 s, `start_period 20 s`); `web` i `admin` na `/healthz` (nginx zwraca 200); `caddy` waliduje konfigurację przy starcie i odpowiada na `/healthz`.
4. Limity pamięci: `api` 512 MB (ADR-0002: „działa na 512 MB RAM”), `web` 64 MB, `admin` 64 MB, `caddy` 128 MB — przez `mem_limit` albo `deploy.resources.limits.memory` (wybierz jedną formę i stosuj wszędzie).
5. Polityki restartu: `unless-stopped` dla wszystkich usług (ADR-0009 pkt 6).
6. `TZ=UTC` dla wszystkich kontenerów (ADR-0003 pkt 2 — wygasanie kodów OTP i znaczniki czasu w jednej strefie). Nie zmieniaj tej wartości w override.
7. Uruchomienie jako użytkownik nieuprzywilejowany (`user: '1000:1000'` albo `USER` w Dockerfile); uprawnienia wolumenów opisz w `README.md`, bo to najczęstsza przyczyna „permission denied”.
8. Sekrety wyłącznie ze środowiska: `.env` nie wchodzi do obrazu ani do repozytorium; w compose podstawiaj zmienne bez wartości domyślnych dla haseł (brak zmiennej = błąd startu, nie puste hasło).
9. Dodaj `logging` z limitem rozmiaru logów (`max-size: 10m`, `max-file: 3`) — bez tego logi zapełnią dysk, na co ma reagować alert z D-16.

**Kontrakt / interfejsy:**
- Nazwy usług i porty: `api:8090`, `web:80` (wewnętrznie), `admin:80` (wewnętrznie), `caddy:80/443`; lokalnie dodatkowo `5173` (web dev) i `5174` (admin dev) poza compose (AGENTS.md §11).
- Wolumeny nazwane: `pb_data`, `caddy_data`, `caddy_config`; wolumeny testowe (T-02) mają odrębne nazwy.
- Zmienne wymagane: `APP_DOMAIN`, `PB_VERSION`, `PB_ADMIN_EMAIL`, `PB_ADMIN_PASSWORD`, `MAIL_FROM`, `CADDY_EMAIL`, `TZ=UTC`.

**Testy (obowiązkowe):**
- `tests/integration/compose/compose.smoke.integration.spec.ts`: po `up -d --build` wszystkie cztery usługi mają stan `healthy` (`docker compose ps --format json`), a `GET http://localhost:8080/healthz` zwraca 200.
- Test limitów: `docker compose config` zawiera limit pamięci dla każdej usługi (asercja na wynik `config`).
- Test negatywny: brak zmiennej `PB_ADMIN_PASSWORD` powoduje czytelny błąd compose, a nie start z pustym hasłem.
- Komenda: `docker compose -f infra/docker/docker-compose.yml --env-file .env config` oraz `npm run docker:up`.

**Kryteria akceptacji:**
- [ ] `npm run docker:up` podnosi cztery usługi; wszystkie raportują `healthy` w ≤ 60 s.
- [ ] Dane PocketBase leżą w nazwanym wolumenie `pb_data`, nie w katalogu repozytorium.
- [ ] Każda usługa ma limit pamięci i politykę `unless-stopped`.
- [ ] W produkcji tylko `caddy` publikuje porty.

**Dowód wykonania (wymagany w PR):**
- `npm run docker:up && docker compose -f infra/docker/docker-compose.yml ps` → wklejona tabela ze stanem `healthy`.
- Wklejony wynik `docker volume ls` oraz `docker inspect` z limitem pamięci.
- Wklejony wynik `curl -i http://localhost:8080/healthz`.

**ADR:** ADR-0009 pkt 5 i 6 (usługi, wolumeny, healthchecki, limity, restart), ADR-0002 pkt 2 (wolumen i klucz podpisujący), ADR-0003 pkt 2 (`TZ=UTC`).
**Ryzyka / uwagi:** `caddy` zależy od `api` przez `depends_on` z warunkiem `service_healthy`. Nie montuj katalogu repozytorium do kontenera produkcyjnego. Uprawnienia wolumenu to najczęstsza przyczyna problemów przy pierwszym uruchomieniu.

---

## D-02 — Dockerfile API: PocketBase z przypiętą wersją

**Cel:** obraz API zawiera PocketBase w wersji przypiętej przez `PB_VERSION`, działa jako użytkownik nieuprzywilejowany, ma healthcheck i uruchamia migracje przez entrypoint.

**Kontekst:** ADR-0002 pkt 1 dopuszcza oficjalny obraz albo własny `Dockerfile` z binarką pobraną po wersji, ale wymaga jednego: **przypięta wersja, nigdy `latest`**. AGENTS.md §7 wskazuje wersję `0.40.5` przypiętą w `PB_VERSION`, a `.env.example` w repozytorium ma jeszcze `PB_VERSION=0.30.0` — ten rozjazd usuwamy w tym zadaniu (jedna wartość w całym repo). ADR-0002 pkt 2 podkreśla, że wolumen zawiera klucz podpisu tokenów, więc obraz nie może zawierać danych.

**Zależy od:** D-01

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `infra/docker/api.Dockerfile` | obraz dwuetapowy: pobranie binarki, katalog `/pb`, użytkownik `pb` |
| utwórz | `apps/api/entrypoint.sh` | `migrate up`, opcjonalny seed, `serve` na `0.0.0.0:8090` |
| zmień | `.env.example` | `PB_VERSION=0.40.5` (jedna wartość w repo) |
| utwórz | `apps/api/README.md` | opis struktury, wersji i sposobu uruchamiania |

**Jak to zrobić (kroki):**
1. Etap 1: `FROM alpine:3.20 AS fetch` — pobierz `pocketbase_<PB_VERSION>_linux_amd64.zip` z wydań projektu i rozpakuj; sumę kontrolną (jeśli wydawca publikuje) zapisz w pliku obok Dockerfile i weryfikuj przy budowie.
2. Etap 2: `FROM alpine:3.20` — tylko binarka i `ca-certificates` (SMTP przez TLS), katalog `/pb/pb_data`, użytkownik `pb` (UID 1000), `VOLUME /pb/pb_data`, `EXPOSE 8090`, `HEALTHCHECK` na `/api/health`, `ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]`.
3. `entrypoint.sh`: (a) ustaw `umask`; (b) jeśli `PB_ADMIN_EMAIL` i `PB_ADMIN_PASSWORD` są ustawione — utwórz konto superadministratora tylko przy pierwszym starcie (`pocketbase superuser upsert`); (c) uruchom `pocketbase migrate up --dir=/pb/pb_data` (idempotentnie); (d) gdy `SEED_ON_START=true` i środowisko nie jest produkcyjne — uruchom `node apps/api/seed/seed.mjs`; (e) `exec pocketbase serve --http=0.0.0.0:8090 --dir=/pb/pb_data`.
4. Migracje i hooki pochodzą z `apps/api/` i są częścią obrazu — wersjonowane razem z kodem (ADR-0002 pkt 3). Nie zmieniaj schematu przez panel `/_/`.
5. Nie loguj `PB_ADMIN_PASSWORD` ani zawartości `.env`; wypisz wyłącznie wersję PocketBase i liczbę zastosowanych migracji.
6. Buduj obraz z kontekstem repozytorium (`context: ../..`), żeby migracje i hooki były dostępne.
7. Sprawdź, że świeży obraz nie zawiera danych: `docker run --rm <obraz> ls /pb/pb_data` ma być puste.

**Kontrakt / interfejsy:**
- `PB_VERSION` = `0.40.5` (jedna wartość w `.env.example` i w CI) — zgodnie z AGENTS.md §7; rozjazd z `0.30.0` usuwamy tutaj.
- Zmienne wejściowe: `PB_ADMIN_EMAIL`, `PB_ADMIN_PASSWORD`, `SEED_ON_START` (domyślnie `false`), `TZ=UTC`.
- Healthcheck obrazu: `GET /api/health` na porcie `8090`; użytkownik `pb` (UID 1000); dane w `/pb/pb_data`.

**Testy (obowiązkowe):**
- `tests/integration/compose/api-image.integration.spec.ts`: (a) obraz buduje się z `PB_VERSION`; (b) `pocketbase --version` w kontenerze zwraca wersję równą `PB_VERSION`; (c) świeży kontener ma pusty katalog danych; (d) healthcheck przechodzi w ≤ 30 s.
- Test negatywny: uruchomienie bez `PB_ADMIN_PASSWORD` nie tworzy konta z pustym hasłem i wypisuje ostrzeżenie (bez wartości hasła w logu).
- Test idempotencji: dwa restarty kontenera nie powodują błędu migracji ani duplikacji konta administratora.
- Komenda: `docker compose -f infra/docker/docker-compose.yml build api && npm run docker:up`.

**Kryteria akceptacji:**
- [ ] Wersja PocketBase w obrazie jest równa `PB_VERSION`; w repo nie ma innej wartości tej wersji.
- [ ] Kontener działa jako użytkownik nieuprzywilejowany.
- [ ] Logi startu nie zawierają haseł ani kodów OTP.
- [ ] Obraz nie zawiera danych — katalog `pb_data` jest pusty przed pierwszym uruchomieniem.

**Dowód wykonania (wymagany w PR):**
- `docker compose build api && docker run --rm <obraz> pocketbase --version` → wklejona wersja.
- Wklejone logi startu (bez sekretów) z informacją o zastosowanych migracjach.
- `grep -rn "0.30.0\|0.40.5" .env.example infra/` → wklejony wynik (jedno trafienie z wersją 0.40.5).

**ADR:** ADR-0002 pkt 1 i 2 (obraz z przypiętą wersją, wolumen z kluczem podpisu), ADR-0009 pkt 5 (użytkownik nieuprzywilejowany, healthcheck).
**Ryzyka / uwagi:** Aktualizacja `PB_VERSION` wpływa na API i migracje — wymaga testów integracyjnych (T-06 do T-09) i przeglądu informacji o zmianach w wydaniu PocketBase. Nie używaj `latest` nawet „na chwilę”.

---

## D-03 — Dockerfile web i admin: wieloetapowe buildy na nginx

**Cel:** obie aplikacje mają wieloetapowe obrazy: build na `node:22-alpine`, serwowanie statycznych plików przez `nginx:alpine` z poprawnymi nagłówkami cache i fallbackiem SPA.

**Kontekst:** ADR-0009 pkt 5 wymaga obrazów wieloetapowych, działających jako użytkownik nieuprzywilejowany i z przypiętymi wersjami obrazów bazowych. ADR-0007 pkt 2 wymaga hostowania panelu pod podścieżką `/admin/` — to najczęstsze źródło błędów z assetami, dlatego panel ma osobny obraz i osobny plik konfiguracyjny nginx z testem na ścieżki. Brak cache'owania `sw.js` jest warunkiem działania aktualizacji PWA z P-05.

**Zależy od:** D-01, F-01, E3-01

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `infra/docker/web.Dockerfile` | build `apps/web`, serwowanie przez nginx, base `/` |
| utwórz | `infra/docker/admin.Dockerfile` | build `apps/admin`, serwowanie przez nginx, base `/admin/` |
| utwórz | `infra/docker/nginx.conf` | `/healthz`, fallback SPA, nagłówki cache dla assetów z hashem |
| utwórz | `.dockerignore` | wykluczenie `node_modules`, `legacy/`, `dist`, `.git`, `pb_data`, `.env` |

**Jak to zrobić (kroki):**
1. Etap budowania: `node:22-alpine`, `npm ci` w korzeniu (workspaces), `npm run build -w @ordynariat/web` (albo `-w @ordynariat/admin`) z `VITE_BASE_PATH` przekazanym jako `ARG`; kopiuj wyłącznie pliki potrzebne do buildu.
2. Etap serwowania: `nginx:alpine` z przypiętym tagiem (np. `nginx:1.27-alpine`), katalog `/usr/share/nginx/html`, konfiguracja z `nginx.conf`.
3. `nginx.conf`: `location = /healthz { return 200 'ok'; }`; `try_files $uri $uri/ /index.html`; nagłówki: `Cache-Control: public, max-age=31536000, immutable` dla `/assets/*` (nazwy z hashem), `no-cache` dla `index.html`, `sw.js` i `manifest.webmanifest` — bez tego użytkownik nie dostanie nowej wersji PWA (P-05).
4. Panel: `admin.Dockerfile` buduje z `VITE_BASE_PATH=/admin/`; w konfiguracji panelu fallback również prowadzi do `index.html`, a assety są pod `/admin/assets/...`.
5. Użytkownik nieuprzywilejowany: nginx nasłuchuje na porcie `8080` w kontenerze (poniżej 1024 wymaga uprawnień), `USER nginx`; w compose `caddy` łączy się po nazwie usługi.
6. Nie kopiuj do obrazu `.env`, `node_modules` z hosta ani katalogu `dist` z repozytorium; `.dockerignore` jest obowiązkowy.
7. Zmierz rozmiary obrazów i zapisz je w `infra/docker/README.md` (oczekiwane < 60 MB każdy).

**Kontrakt / interfejsy:**
- Port wewnętrzny nginx: `8080`; `/healthz` zwraca 200 z treścią `ok`.
- Nagłówki cache: `/assets/*` → `immutable`; `index.html`, `sw.js`, `manifest.webmanifest` → `no-cache`.
- `ARG VITE_BASE_PATH` (`/` dla web, `/admin/` dla admin) i `ARG VITE_PB_URL` przekazywane w czasie budowy (wartości publiczne, nie sekrety).

**Testy (obowiązkowe):**
- `tests/integration/compose/web-image.integration.spec.ts`: (a) `GET /healthz` zwraca 200; (b) `GET /` zwraca `index.html`; (c) `GET /spiewnik/barka` zwraca `index.html` (fallback SPA); (d) nagłówek `Cache-Control` dla pliku z `/assets/` zawiera `immutable`, a dla `index.html` zawiera `no-cache`.
- `tests/integration/compose/admin-image.integration.spec.ts`: (a) `GET /admin/` zwraca `index.html` panelu; (b) `GET /admin/pielgrzymki` zwraca `index.html`; (c) wszystkie ścieżki assetów w HTML zaczynają się od `/admin/`.
- Test negatywny: obraz nie zawiera `.env` ani plików `*.map` (asercja na `docker run ls`).
- Komenda: `docker compose build web admin && npm run docker:up`.

**Kryteria akceptacji:**
- [ ] Oba obrazy budują się z `npm ci` w monorepo i nie kopiują `node_modules` z hosta.
- [ ] `index.html` i `sw.js` nie są cache'owane długoterminowo.
- [ ] Panel działa pod `/admin/` z poprawnymi ścieżkami assetów.
- [ ] Kontenery działają jako użytkownik nieuprzywilejowany.

**Dowód wykonania (wymagany w PR):**
- `docker images | grep ordynariat` → wklejone rozmiary obrazów.
- Wklejone nagłówki odpowiedzi dla `/`, `/assets/<plik>`, `/spiewnik/barka` i `/admin/pielgrzymki`.
- Wklejony fragment `nginx.conf` z nagłówkami cache.

**ADR:** ADR-0009 pkt 5 (wieloetapowe obrazy, nginx), ADR-0007 pkt 2 (base `/admin/`), ADR-0005 pkt 5 (aktualizacja PWA wymaga braku cache na `sw.js`).
**Ryzyka / uwagi:** Złe `base` i zbyt agresywny cache na `index.html` to dwa najczęstsze błędy tej konfiguracji — oba pokryte testami. Aktualizacja obrazu `nginx` to zmiana zależności infrastrukturalnej i należy do Dependabota (D-12).

---

## D-04 — Caddyfile: HTTPS i fallback SPA dla obu aplikacji

**Cel:** jeden plik `Caddyfile` obsługuje HTTPS dla domeny produkcyjnej i rozdziela ruch: `/admin/*` do panelu, `/api/*` do PocketBase, pozostałe ścieżki do aplikacji pielgrzyma, z fallbackiem SPA.

**Kontekst:** ADR-0007 pkt 3 podaje wzorzec `handle`/`try_files` dla obu aplikacji i wymaga, żeby ten sam plik działał lokalnie i na produkcji; konsekwencje negatywne ADR-0007 ostrzegają, że bez fallbacku SPA odświeżenie `/spiewnik/barka` zwróci 404. Caddy odpowiada też za automatyczny certyfikat (ADR-0009, „Reverse proxy”). Dziś katalog `infra/caddy/` zawiera tylko `.gitkeep`.

**Zależy od:** D-01

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `infra/caddy/Caddyfile` | konfiguracja z `APP_DOMAIN`, fallback SPA, miejsce na nagłówki bezpieczeństwa (R-06), `/healthz` |
| zmień | `.env.example` | `APP_DOMAIN`, `CADDY_EMAIL` |
| utwórz | `infra/caddy/README.md` | jak działa routing i jak dodać nową aplikację |

**Jak to zrobić (kroki):**
1. Blok główny: domena z `APP_DOMAIN` i `tls` z `CADDY_EMAIL`; dla `localhost` Caddy wystawi certyfikat wewnętrzny — lokalnie ten sam plik działa bez zmian.
2. Routing w kolejności: `handle /api/* { reverse_proxy api:8090 }` → `handle /admin/* { root * /srv/admin; try_files {path} /index.html; file_server }` → `handle { root * /srv/web; try_files {path} /index.html; file_server }`. Kolejność bloków decyduje o poprawności — bloki szczegółowe muszą być przed ogólnym.
3. `/healthz`: prosta odpowiedź 200 (`respond /healthz 200`), żeby smoke test nie zależał od bazy.
4. Kompresja `encode zstd gzip`; miejsce na nagłówki bezpieczeństwa (CSP, HSTS, X-Frame-Options, X-Content-Type-Options, Referrer-Policy) — dostarcza je R-06; tutaj nie duplikuj wartości, zostaw komentarz wskazujący na R-06.
5. Logi: `log` z formatem `json` do pliku w `/var/log/caddy` z rotacją (`roll_size 10MiB`, `roll_keep 5`); nie loguj ciał żądań.
6. Nie umieszczaj w `Caddyfile` żadnych sekretów — wyłącznie odwołania do zmiennych środowiskowych.
7. Blokada panelu diagnostycznego: `respond /_/* 404`. Panel `/_/` PocketBase nie jest panelem organizatora (ADR-0002 pkt 6) i nie może być publicznie dostępny — blokujemy go na reverse proxy, bez przekierowania i bez informacji, że istnieje. Dostęp awaryjny wyłącznie przez tunel SSH na port `8090` (opisz procedurę w `infra/caddy/README.md`).
8. Weryfikacja: `docker compose exec caddy caddy validate --config /etc/caddy/Caddyfile`.

**Kontrakt / interfejsy:**
- Routing: `/api/*` → `api:8090`; `/_/*` → 404 (panel diagnostyczny zablokowany na reverse proxy); `/admin/*` → pliki panelu; `/*` → pliki aplikacji pielgrzyma; `/healthz` → 200.
- Nagłówki bezpieczeństwa (CSP, HSTS, X-Frame-Options, X-Content-Type-Options, Referrer-Policy) dostarcza R-06 w E8; w tym zadaniu zostaw dla nich miejsce w konfiguracji i nie duplikuj wartości.
- Zmienne: `APP_DOMAIN`, `CADDY_EMAIL` (z `.env`).
- Ten sam plik obowiązuje lokalnie i na produkcji (ADR-0007 pkt 3) — różnice wyłącznie przez zmienne.

**Testy (obowiązkowe):**
- `tests/integration/compose/caddy.integration.spec.ts`: (a) `GET http://localhost:8080/healthz` → 200; (b) `GET /spiewnik/barka` → `index.html` aplikacji pielgrzyma; (c) `GET /admin/pielgrzymki` → `index.html` panelu; (d) `GET /api/health` → odpowiedź PocketBase (JSON, nie HTML); (e) nagłówek kompresji obecny dla HTML; (f) `GET /_/` → 404 bez nagłówka `Location`.
- Test negatywny: `GET /api/nie-ma-takiej` zwraca JSON błędu z API, a nie `index.html` — dowód poprawnej kolejności bloków `handle`.
- Komenda: `docker compose exec caddy caddy validate --config /etc/caddy/Caddyfile` oraz `npm run docker:up`.

**Kryteria akceptacji:**
- [ ] Oba frontendy i API działają pod jednym adresem (port 8080 lokalnie, domena na produkcji).
- [ ] Odświeżenie głębokiego adresu w obu aplikacjach zwraca aplikację, nie 404.
- [ ] Żądanie do `/api/*` nigdy nie zwraca HTML.
- [ ] `GET /_/` zwraca 404 i nie zdradza istnienia panelu diagnostycznego.
- [ ] `caddy validate` przechodzi bez ostrzeżeń.

**Dowód wykonania (wymagany w PR):**
- `docker compose exec caddy caddy validate --config /etc/caddy/Caddyfile` → wklejony wynik `Valid configuration`.
- Wklejone odpowiedzi nagłówków dla czterech ścieżek z testów.
- Wklejony fragment `Caddyfile` z widoczną kolejnością bloków.

**ADR:** ADR-0007 pkt 3 (fallback SPA i podział ruchu), ADR-0009 pkt 6 (usługa `caddy`). Nagłówki bezpieczeństwa: R-06.
**Ryzyka / uwagi:** Na produkcji pierwszy start Caddy wymaga otwartych portów 80 i 443 (weryfikacja ACME). Nie testuj konfiguracji na domenie produkcyjnej — użyj staging (D-13).

---

## D-05 — Budżety wydajnościowe i Lighthouse CI jako bramka w CI

**Cel:** budżety wydajności są egzekwowane w CI: job `lighthouse` mierzy LCP, CLS, TBT i rozmiar zasobów dla trasy krytycznej, publikuje raport jako artefakt i blokuje merge przy przekroczeniu progu.

**Kontekst:** ADR-0005 pkt 7 wyznacza budżety (LCP < 2,5 s na 4G, TTI < 3,5 s, initial JS < 250 kB gzip, CLS < 0,1), AGENTS.md §8.4 dodaje twarde „przekroczenie = zadanie wraca do poprawy”, a ADR-0006 pkt 7 wymaga, żeby Lighthouse CI był częścią bramki dla `apps/web`. Konfiguracja progów i kontrola rozmiaru bundla powstają po stronie aplikacji (E4/P-08); to zadanie dostarcza job, który je uruchamia i egzekwuje, oraz miejsce w wymaganych checkach (D-08).

**Zależy od:** D-01, T-01

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `.github/workflows/ci.yml` (szkielet z jobem `lighthouse`) | job z budową, serwowaniem `dist` i uruchomieniem Lighthouse CI |
| zmień | `.github/actions/setup/action.yml` | wspólna akcja Node 22 + `npm ci` z cache |
| utwórz | `docs/architecture/wydajnosc.md` | tabela budżetów, progi i interpretacja wyników |
| zmień | `package.json` | skrypt `ci:lighthouse` używany przez job |

**Jak to zrobić (kroki):**
1. Job `lighthouse` zależy od `build`: pobiera artefakt `dist-web`, uruchamia serwer statyczny (`npx serve` albo `vite preview`) na porcie `4173` i wykonuje `lhci autorun` z konfiguracją z `tests/lighthouse/lighthouserc.json` (P-08).
2. Asercje: `categories:performance >= 0.9`, `largest-contentful-paint <= 2500`, `cumulative-layout-shift <= 0.1`, `interactive <= 3500`, `total-blocking-time <= 300`, `resource-summary:script:size <= 256000` (bajty). Progi trzymaj w pliku konfiguracyjnym, nie w YAML-u workflow — zmiana progu ma być widoczna w diffie.
3. Zakres tras: na PR do `master` i na `master` mierz `/plan` i `/logowanie`; na PR roboczych tylko `/plan` (oszczędność minut CI zgodnie z ADR-0006, konsekwencje negatywne).
4. Throttling mobile 4G jest obowiązkowy (ustawienie w konfiguracji z P-08) — bez niego pomiar dotyczy maszyny CI, nie telefonu w trasie.
5. Artefakt: raport HTML + JSON jako `lighthouse-report` (retencja 7 dni); przy niepowodzeniu wypisz w logu tabelę „metryka → wynik → próg”.
6. Job `build` uruchamia dodatkowo `node scripts/check-bundle-size.mjs` (P-08) i failuje przy initial JS > 250 kB gzip.
7. Nazwa joba `lighthouse` musi trafić na listę wymaganych checków w D-08 — zmiana nazwy cicho znosi bramkę.

**Kontrakt / interfejsy:**
- Nazwa joba: `lighthouse`; artefakt: `lighthouse-report`; port serwera: `4173`.
- Pliki konfiguracyjne (własność E4/P-08, konsumowane tutaj): `tests/lighthouse/lighthouserc.json`, `tests/lighthouse/budgets.json`, `scripts/check-bundle-size.mjs`.
- Budżety: initial JS ≤ 250 kB gzip, LCP ≤ 2500 ms (4G mobile), CLS ≤ 0,1, TBT ≤ 300 ms, performance ≥ 0,9.

**Testy (obowiązkowe):**
- Test konfiguracji workflow: plik jest poprawnym YAML-em, zawiera job `lighthouse` z `timeout-minutes` i krokiem uruchamiającym `lhci autorun` (asercja na treść pliku w teście `tests/unit/ci/workflow.spec.ts`).
- Test bramki: po celowym dodaniu dużego, nieużywanego zasobu do initial chunka job `build` failuje na `check-bundle-size.mjs` (dowód w PR).
- Test negatywny: przy wyłączonym throttlingu konfiguracja jest uznana za błędną (test sprawdza obecność ustawień throttlingu w `lighthouserc.json`).
- Komenda: `npm run ci:lighthouse` lokalnie (uruchamia Lighthouse na zbudowanym `dist`).

**Kryteria akceptacji:**
- [ ] Job `lighthouse` istnieje w `ci.yml`, publikuje raport i blokuje merge przy naruszeniu progu.
- [ ] `node scripts/check-bundle-size.mjs` jest uruchamiane w CI i failuje powyżej 250 kB gzip.
- [ ] Progi są zdefiniowane w plikach konfiguracyjnych, nie w workflow.
- [ ] Raport Lighthouse jest dostępny jako artefakt po każdym przebiegu.

**Dowód wykonania (wymagany w PR):**
- Zrzut ekranu zielonego joba `lighthouse` z tabelą metryk.
- Wklejony fragment logu z faila po przekroczeniu budżetu (celowo dodany duży zasób).
- Wklejony fragment `ci.yml` z jobem `lighthouse` i `timeout-minutes`.

**ADR:** ADR-0005 pkt 7 (budżety), ADR-0006 pkt 7 (Lighthouse jako bramka), ADR-0009 pkt 1 (job w CI), AGENTS.md §8.4.
**Ryzyka / uwagi:** Wyniki Lighthouse w CI są obciążone szumem — progi są ustalone dla mobile 4G z throttlingiem; nie „poprawiaj” wyniku przez wyłączenie throttlingu ani podniesienie budżetu (zmiana budżetu wymaga nowego ADR-a).

---

## D-06 — Workflow CI: lint, typecheck, test jednostkowy, build, build obrazów

**Cel:** każdy Pull Request uruchamia podstawowe joby jakości (lint, typecheck, testy jednostkowe, build aplikacji, build obrazów Docker) z cache npm i równoległym wykonaniem — szybka porażka zamiast długiego oczekiwania.

**Kontekst:** ADR-0009 pkt 1 wylicza joby, a konsekwencje negatywne mówią o czasie 10–15 min na pełny przebieg i o limitach minut GitHub Actions dla repozytoriów prywatnych. Dlatego workflow dzielimy: to zadanie dostarcza joby szybkie (do ~10 min), D-07 dokłada integracyjne i E2E, D-05 dokłada bramkę wydajnościową, a D-08 i D-09 domykają proces (wymagane checki i szablon PR). Dziś katalog `.github/` nie istnieje.

**Zależy od:** D-05, T-01

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `.github/workflows/ci.yml` | joby `lint`, `typecheck`, `test`, `build`, `docker` z cache npm |
| utwórz | `.github/actions/setup/action.yml` | wspólna akcja: Node 22 + `npm ci` z cache |
| zmień | `package.json` | skrypty `ci:lint`, `ci:typecheck`, `ci:test`, `ci:build` |

**Jak to zrobić (kroki):**
1. Wyzwalacze: `pull_request` do `master` oraz `push` na `master`; `concurrency` z `cancel-in-progress: true` (kolejny push anuluje poprzedni przebieg i nie blokuje kolejki).
2. Joby tego zadania: `lint` (ESLint + Prettier `--check`), `typecheck` (`vue-tsc --noEmit` dla obu aplikacji), `test` (Vitest unit + component + pokrycie z progiem z E6/T-15), `build` (`npm run build --workspaces --if-present` + `node scripts/check-bundle-size.mjs`), `docker` (build obrazów bez pushu).
3. `needs`: `build` zależy od `lint` i `typecheck`; `docker` zależy od `build` — długa praca nie startuje, jeśli trywialny błąd już failował.
4. Cache: `actions/setup-node@v4` z `cache: 'npm'` i kluczem opartym o `package-lock.json`; nie cache'uj `node_modules` ręcznie (cache npm jest szybszy i bezpieczniejszy).
5. `timeout-minutes`: `lint` 10, `typecheck` 15, `test` 15, `build` 20, `docker` 25 — job bez timeoutu blokuje kolejkę w nieskończoność.
6. Artefakty: `coverage-report`, `dist-web` i `dist-admin` (retencja 7 dni) — używane przez D-05 (Lighthouse) i D-07 (E2E).
7. Sekrety: w tym workflow nie ma żadnych sekretów poza `GITHUB_TOKEN` (uprawnienia `contents: read`, `packages: read`); publikacja obrazów (D-12) używa `packages: write` w osobnym workflow.
8. Nie uruchamiaj tu pełnego E2E ani integracji — ich miejsce jest w D-07.

**Kontrakt / interfejsy:**
- Nazwy jobów: `lint`, `typecheck`, `test`, `build`, `docker`; joby z D-05 (`lighthouse`) i D-07 (`integration`, `e2e`) dopisują się do tego samego pliku.
- Artefakty: `coverage-report`, `dist-web`, `dist-admin`.
- Zmienne środowiskowe: `TZ=UTC`, `NODE_VERSION=22`.
- Wspólna akcja `.github/actions/setup` z parametrem `node-version` (domyślnie `22`).

**Testy (obowiązkowe):**
- `tests/unit/ci/workflow.spec.ts`: `ci.yml` jest poprawnym YAML-em; zawiera joby `lint`, `typecheck`, `test`, `build`, `docker` o dokładnie takich nazwach; każdy ma `timeout-minutes`; żaden krok nie używa sekretów poza `GITHUB_TOKEN`.
- Test negatywny: celowy błąd typów w `apps/web` powoduje czerwony job `typecheck`, a błąd formatowania — czerwony job `lint` (dowód w PR).
- Test cache: drugi przebieg przy niezmienionym `package-lock.json` instaluje zależności w < 60 s.
- Komenda: `npm run lint && npm run typecheck && npm run test && npm run build`.

**Kryteria akceptacji:**
- [ ] Pięć jobów przechodzi na PR w czasie ≤ 10 minut łącznie.
- [ ] Cache npm skraca instalację do < 60 s.
- [ ] Artefakty `coverage-report` i `dist-*` są publikowane.
- [ ] Workflow nie wymaga żadnych sekretów poza domyślnym tokenem.

**Dowód wykonania (wymagany w PR):**
- Zrzut ekranu zielonych pięciu jobów z czasami.
- Wklejony fragment `ci.yml` z listą jobów i `timeout-minutes`.
- Wklejony przebieg po celowym błędzie formatowania (czerwony `lint`).

**ADR:** ADR-0009 pkt 1 (joby CI), ADR-0006 (poziom 1 testów w CI), AGENTS.md §9 (bramka przed uznaniem zadania za skończone).
**Ryzyka / uwagi:** Limity minut GitHub Actions — nie dodawaj pełnego E2E do tych jobów. Zmiana nazwy joba cicho znosi wymóg w ochronie gałęzi (D-08) — po zmianie nazw zaktualizuj ustawienia repozytorium.

---

## D-07 — Joby integracyjne i E2E w CI (PocketBase jako service)

**Cel:** CI uruchamia testy integracyjne przeciwko PocketBase dostarczonemu jako usługa oraz testy E2E Playwright przeciwko pełnemu stosowi podniesionemu przez `docker compose`.

**Kontekst:** ADR-0009 pkt 1 wymienia `test:integration` z PocketBase w `services:` oraz `e2e` z `docker compose`; ADR-0006, rozważone alternatywy, odrzuca Testcontainers na rzecz compose, bo compose w GitHub Actions działa natywnie i jest tym samym, czego używa produkcja. Harness z T-02 wykrywa `CI=true` i nie startuje własnego kontenera — dwa starty to najczęstszy błąd w tej konfiguracji.

**Zależy od:** D-06, T-02, T-10

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| zmień | `.github/workflows/ci.yml` | joby `integration` i `e2e` |
| zmień | `tests/integration/globalSetup.ts` | gałąź `CI=true`: połączenie z usługą zamiast startu kontenera |
| utwórz | `tests/integration/ci/README.md` | różnice między CI a uruchomieniem lokalnym |
| utwórz | `tests/e2e/README.md` | gdzie szukać raportów i zrzutów po nieudanym przebiegu |

**Jak to zrobić (kroki):**
1. Job `integration`: `services.pocketbase` z obrazem w wersji `PB_VERSION`, port `8090:8090`, `options` z healthcheckiem; kroki: `npm ci` → migracje → konto administratora testowego → `npm run test:integration` → publikacja logów przy niepowodzeniu.
2. Zmienne joba `integration`: `PB_TEST_URL=http://127.0.0.1:8090`, `PB_ADMIN_EMAIL`, `PB_ADMIN_PASSWORD` (wartości testowe z sekretów repozytorium), `TZ=UTC`.
3. Job `e2e`: zależy od `build`; uruchamia `docker compose -f infra/docker/docker-compose.yml up -d --build`, czeka na `/healthz`, potem `npx playwright test` na Chromium i WebKit; na końcu `docker compose logs` przy niepowodzeniu.
4. Selektywność: na PR roboczych uruchom 2–3 scenariusze E2E (logowanie OTP, zapis, deep-link), pełny zestaw na PR do `master` i na `master` (ADR-0006, konsekwencje negatywne).
5. Artefakty: `playwright-report` (HTML + trace), logi kontenerów, zrzuty ekranu z nieudanych testów; retencja 7 dni.
6. Pułapka: usługa `services` nie ma dostępu do wolumenu z hosta — baza w CI jest efemeryczna, a schemat odtwarzany migracjami (dodatkowo testuje to E6/T-07).
7. Nie używaj sekretów produkcyjnych w żadnym z tych jobów.

**Kontrakt / interfejsy:**
- Nazwy jobów: `integration`, `e2e` (wymagane checki w D-08).
- Zmienne: `PB_TEST_URL`, `PB_ADMIN_EMAIL`, `PB_ADMIN_PASSWORD`, `E2E_BASE_URL=http://localhost:8080`, `TZ=UTC`.
- W trybie CI harness NIE uruchamia `docker compose`; lokalnie uruchamia kontener testowy z T-02.
- Artefakty: `playwright-report`, `integration-logs`.

**Testy (obowiązkowe):**
- Przebieg CI: job `integration` wykonuje testy `access-rules`, `migrations` i `auth/otp`; job `e2e` wykonuje cztery scenariusze z T-10 na Chromium i WebKit.
- Test negatywny: przy niedostępnej usłudze `integration` kończy się w ≤ 60 s z komunikatem zawierającym adres i ostatnie linie logów; nieudany scenariusz E2E publikuje trace i zrzut ekranu.
- Test spójności: lokalny `npm run test:integration` uruchamia ten sam zestaw plików co CI (jedna konfiguracja `vitest.integration.config.ts`).
- Komenda: `npm run test:integration`, `npx playwright test --project=chromium`.

**Kryteria akceptacji:**
- [ ] Joby `integration` i `e2e` przechodzą na PR do `master`.
- [ ] W CI nie startuje drugi kontener PocketBase (usługa zamiast compose).
- [ ] Przy niepowodzeniu artefakty zawierają logi kontenerów i raport Playwright.
- [ ] Sekrety produkcyjne nie są używane w jobach testowych.

**Dowód wykonania (wymagany w PR):**
- Zrzut ekranu zielonych jobów `integration` i `e2e` z listą wykonanych plików testowych.
- Wklejony fragment `ci.yml` z sekcją `services` i krokiem `playwright test`.
- Wklejony link do artefaktu `playwright-report` z przebiegu PR.

**ADR:** ADR-0009 pkt 1 (`test:integration` z `services:`, `e2e` przez compose), ADR-0006 (poziomy 2 i 4 testów).
**Ryzyka / uwagi:** Pełne E2E wydłuża CI do ~10–15 min (ADR-0006, konsekwencje negatywne) — trzymaj selektywność. Nie dodawaj opóźnień do oczekiwania na stos; czekaj na `/healthz`.

---

## D-08 — Ochrona gałęzi `master`: wymagany PR i wymagane checki

**Cel:** bezpośredni push na `master` jest zablokowany, a merge wymaga PR i zielonych checków z D-05, D-06, D-07 i D-09; konfiguracja jest udokumentowana i sprawdzalna testem.

**Kontekst:** AGENTS.md §4.1 mówi wprost, że `master` jest chroniony i przyjmuje zmiany tylko przez Pull Request, a ADR-0009 pkt 2 wymaga, żeby wymóg przejścia CI był ustawiony w ustawieniach repozytorium, a nie tylko w pliku workflow. Wyjątek od ADR-0009: pierwszy commit inicjalizujący repozytorium, wykonany bezpośrednio przez właściciela. Ustawienia repozytorium zmienia człowiek — operacje na GitHubie wymagają zgody (AGENTS.md §3).

**Zależy od:** D-06

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `.github/CODEOWNERS` | właściciel przeglądu dla `apps/api/**`, `infra/**`, `.github/**`, `docs/adr/**` |
| zmień | `docs/architecture/operacje.md` | sekcja „Ustawienia repozytorium” z listą wymaganych checków i wyjątkiem inicjalizacyjnym |
| utwórz | `.github/ISSUE_TEMPLATE/zadanie.md` | szablon zadania zgodny z `docs/backlog/` |

**Jak to zrobić (kroki):**
1. `CODEOWNERS`: `apps/api/**`, `infra/**`, `.github/**`, `docs/adr/**` — właściciel produktu; pozostałe katalogi bez wymogu (jednoosobowy zespół nie może wymagać dwóch recenzentów na wszystko).
2. Udokumentuj w `docs/architecture/operacje.md` konfigurację do ustawienia w GitHubie: `Require a pull request before merging`, `Require status checks to pass` z listą nazw jobów, `Require branches to be up to date`, zakaz force push i usuwania gałęzi, brak obejść (`Do not allow bypassing`).
3. Lista wymaganych checków to dokładnie nazwy jobów z `ci.yml`: `lint`, `typecheck`, `test`, `build`, `docker` (D-06), `lighthouse` (D-05), `integration` i `e2e` (D-07), `commits` (D-09). Test porównuje tę listę z nazwami jobów — zmiana nazwy joba bez aktualizacji ustawień cicho znosi wymóg.
4. Nie dodawaj wymogu dwóch zatwierdzeń — przy jednoosobowym zespole zablokuje pracę; zamiast tego wymagaj zielonego CI i szablonu PR (D-09).
5. Wyjątek inicjalizacyjny opisz jawnie, żeby nie wyglądał na obejście zasady.
6. Zrzut ekranu ustawień oraz komunikat odrzuconego pushu dołącz do dokumentacji — to dowód, że ochrona działa, a nie deklaracja.

**Kontrakt / interfejsy:**
- Wymagane checki: `lint`, `typecheck`, `test`, `build`, `docker`, `lighthouse`, `integration`, `e2e`, `commits`.
- Pliki: `.github/CODEOWNERS`, sekcja w `docs/architecture/operacje.md`, `.github/ISSUE_TEMPLATE/zadanie.md`.
- Zasada: każdy PR odnosi się do zadania z `docs/backlog/` i zawiera dowód wykonania (szablon w D-09).

**Testy (obowiązkowe):**
- `tests/unit/ci/branch-protection.spec.ts`: lista wymaganych checków w `docs/architecture/operacje.md` jest identyczna ze zbiorem nazw jobów w `ci.yml`; test failuje przy rozjeździe.
- Test procesu (ręczny, udokumentowany): próba pushu bezpośrednio na `master` kończy się odrzuceniem przez repozytorium — komunikat wklejony do `operacje.md`.
- Test negatywny: PR z czerwonym jobem nie ma aktywnego przycisku merge (zrzut ekranu).
- Komenda: `npm run test --project shared -- branch-protection`.

**Kryteria akceptacji:**
- [ ] Bezpośredni push na `master` jest odrzucany przez repozytorium.
- [ ] Merge wymaga zielonych checków wymienionych w kroku 3.
- [ ] Lista checków w dokumentacji jest zgodna z nazwami jobów (pilnuje tego test).
- [ ] Instrukcja konfiguracji i zrzuty potwierdzające są w `docs/architecture/operacje.md`.

**Dowód wykonania (wymagany w PR):**
- Zrzut ekranu ustawień ochrony gałęzi z listą wymaganych checków.
- Zrzut ekranu odrzuconego pushu na `master`.
- Wklejony wynik testu `branch-protection`.

**ADR:** ADR-0009 pkt 2 (ochrona gałęzi, wymagany PR), AGENTS.md §3 i §4.1.
**Ryzyka / uwagi:** Ustawienia repozytorium zmienia człowiek (AGENTS.md §3.1) — agent przygotowuje pliki i instrukcję, a nie klika w ustawieniach. Po każdej zmianie nazw jobów sprawdź listę wymaganych checków.

---

## D-09 — Szablon PR i konwencja commitów egzekwowana w CI

**Cel:** każdy PR ma wypełniony szablon z dowodem wykonania i checklistą z AGENTS.md §12, a komunikaty commitów są sprawdzane automatycznie w CI w formacie Conventional Commits.

**Kontekst:** AGENTS.md §4.2 definiuje Conventional Commits i listę dozwolonych zakresów (`api`, `web`, `admin`, `ui`, `shared`, `api-client`, `infra`, `ci`, `docs`, `adr`, `deps`), a §12 wymaga checklisty końcowej. Repozytorium ma już `husky` i `lint-staged` w `package.json`, ale nie ma szablonu PR ani sprawdzania komunikatów w CI — bez tego commity bez zakresu i „poprawki po review” przechodzą niezauważone.

**Zależy od:** D-06

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `.github/pull_request_template.md` | checklista AGENTS.md §12, sekcja dowodu, wiersz wyników Lighthouse |
| utwórz | `commitlint.config.js` | reguły Conventional Commits z listą zakresów repo |
| zmień | `.github/workflows/ci.yml` | job `commits` sprawdzający komunikaty z zakresu PR |
| zmień | `package.json` | zależność `@commitlint/cli`, skrypt `ci:commits`, hook `commit-msg` |

**Jak to zrobić (kroki):**
1. Szablon PR: sekcje „Co i dlaczego”, „Zadanie z backlogu” (identyfikator), „Dowód wykonania” (polecenie + wklejony wynik), „Wynik Lighthouse: LCP … / CLS … / JS … kB gzip”, checklista z AGENTS.md §12 oraz checkbox „Nie wykonano żadnej operacji na GitHubie bez zgody”.
2. `commitlint.config.js`: `type-enum` (`feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`), `scope-enum` z zakresami z AGENTS.md §4.2, `subject-max-length` 100, wymagany zakres dla typów `feat` i `fix`.
3. Hook `commit-msg` przez husky (już jest w repo) — lokalne sprawdzenie przed commitem.
4. Job `commits` w CI: dla PR sprawdź komunikaty wszystkich commitów z zakresu `base...head` przez `commitlint --from ... --to ...`; przy błędzie wypisz komunikat i oczekiwany format.
5. Dopisz job `commits` do listy wymaganych checków w D-08 (zmiana ustawień po stronie człowieka).
6. Nie wymuszaj jednego commita na PR ani zakazu `--amend` — sprawdzasz format, nie historię.

**Kontrakt / interfejsy:**
- Format: `<typ>(<zakres>): <opis w trybie rozkazującym, po angielsku>`; dozwolone typy i zakresy zgodne z AGENTS.md §4.2.
- Nazwa joba: `commits`; skrypt: `npm run ci:commits`.
- Szablon PR wymaga: identyfikatora zadania, dowodu (polecenie + wynik), checkboxów z AGENTS.md §12.

**Testy (obowiązkowe):**
- `tests/unit/ci/commitlint.spec.ts`: konfiguracja zawiera wszystkie typy i zakresy z AGENTS.md §4.2; komunikat `poprawki po review` failuje; `feat(auth): add OTP resend cooldown` przechodzi; `feat: bez zakresu` failuje (zakres wymagany dla `feat`).
- Test szablonu: `pull_request_template.md` zawiera sekcje z kroku 1 (asercja na treść pliku).
- Test negatywny: PR z commitem niezgodnym z konwencją ma czerwony job `commits` (dowód w PR).
- Komenda: `npm run ci:commits` oraz `npx commitlint --from HEAD~1 --to HEAD`.

**Kryteria akceptacji:**
- [ ] Każdy PR ma szablon z sekcją dowodu wykonania i checklistą AGENTS.md §12.
- [ ] Commit niezgodny z Conventional Commits blokuje CI (job `commits`).
- [ ] Zakresy i typy są zgodne z AGENTS.md §4.2 (pilnuje tego test).
- [ ] Job `commits` jest na liście wymaganych checków (D-08).

**Dowód wykonania (wymagany w PR):**
- Zrzut ekranu nowego PR z wypełnionym szablonem.
- Wklejony przebieg joba `commits` dla commita poprawnego i dla celowo błędnego.
- Wklejony fragment `commitlint.config.js` z listą zakresów.

**ADR:** AGENTS.md §4.2 i §12 (Conventional Commits, checklista), ADR-0009 pkt 2 (bramka jakości na PR).
**Ryzyka / uwagi:** Zbyt rygorystyczny `subject-max-length` irytuje i skłania do obejść — 100 znaków jest kompromisem. Nie sprawdzaj historii istniejącej przed wdrożeniem (stare commity nie spełniają konwencji); job działa na zakresie PR.

---

## D-10 — Deploy na tag: backup przed, smoke test po

**Cel:** wdrożenie uruchamiane tagiem `v*` lub ręcznie wykonuje po kolei: backup bazy, pobranie obrazów, `up -d`, smoke test; przy niepowodzeniu automatycznie przywraca poprzednią wersję.

**Kontekst:** ADR-0009 pkt 3 wymaga dokładnie tej sekwencji, a pkt 10 wskazuje rollback przez zmianę tagu obrazu. Najczęstsza przyczyna utraty danych jest wyeliminowana, bo backup przed wdrożeniem to wymaganie, nie ostrożność. Dziś nie ma ani workflow, ani skryptów w `infra/scripts/`.

**Zależy od:** D-02, D-03, D-12, D-15

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `.github/workflows/deploy.yml` | `workflow_dispatch` i `push: tags: v*`; wdrożenie przez SSH |
| utwórz | `infra/scripts/deploy.sh` | backup, pull, up -d, healthcheck, smoke, rollback przy błędzie |
| utwórz | `infra/scripts/smoke.sh` | smoke test po wdrożeniu |
| zmień | `.env.example` | `IMAGE_TAG` (na produkcji konkretna wersja, nie `latest`) |

**Jak to zrobić (kroki):**
1. `deploy.yml`: wyzwalacze `workflow_dispatch` (parametr `tag`) i `push` tagu `v*`; sekrety `DEPLOY_SSH_KEY`, `DEPLOY_HOST`, `DEPLOY_USER`; krok wywołujący `infra/scripts/deploy.sh <tag>` na serwerze.
2. `deploy.sh`: (a) zapisz bieżący `IMAGE_TAG` z `.env` do `/tmp/previous_tag`; (b) wykonaj `infra/scripts/backup.sh` — jeśli backup zawiedzie, PRZERWIJ wdrożenie (bez backupu nie ma wdrożenia); (c) ustaw nowy `IMAGE_TAG`; (d) `docker compose pull` i `docker compose up -d`; (e) poczekaj na healthchecki (maks. 120 s); (f) uruchom `smoke.sh`; (g) przy niepowodzeniu przywróć poprzedni tag, `up -d`, ponów `smoke.sh` i zakończ błędem.
3. `smoke.sh`: `GET /healthz` (200), `GET /api/health`, `GET /admin/` (200), `GET /_/` (404 — potwierdzenie blokady z D-04), żądanie `request-otp` na adres testowy (odpowiedź bez kodu) i pobranie listy pieśni przez API z sesją administratora testowego. Każdy krok z limitem 10 s.
4. Migracje wykonują się przy starcie kontenera (D-14) — `deploy.sh` czeka na healthcheck, a nie odpala migracji ręcznie.
5. Nie loguj sekretów: `set -x` wyłączone wokół komend z hasłami; `.env` na serwerze ma uprawnienia `600`.
6. Wdrażaj wyłącznie obrazy z tagiem `sha-*` albo wersją (D-12) — nie wdrażaj `latest` zbudowanego na PR.
7. Wdróż najpierw na staging (D-13) i dopiero potem na produkcję — ta sama procedura, inne zmienne.

**Kontrakt / interfejsy:**
- `infra/scripts/deploy.sh <tag>` — kody wyjścia: 0 sukces, 1 błąd wdrożenia (po rollbacku), 2 brak backupu.
- `infra/scripts/smoke.sh <base_url>` — kod 0 przy wszystkich krokach zielonych, 1 przy pierwszym niepowodzeniu z wypisaniem kroku.
- `IMAGE_TAG` w `.env` na serwerze steruje wersją; rollback = przywrócenie poprzedniej wartości.
- Kolejność obowiązkowa: backup → pull → up -d → healthcheck → smoke → (rollback przy błędzie).

**Testy (obowiązkowe):**
- Test na staging (D-13): wdrożenie tagu przechodzi całą sekwencję, smoke test zielony.
- Test negatywny 1: symulowany brak backupu przerywa wdrożenie z kodem 2 i NIE zmienia działającej wersji.
- Test negatywny 2: celowo psuty smoke test (zły `base_url`) powoduje automatyczny rollback i kod 1; dowód: log z sekwencją `rollback started` … `rollback finished`.
- Komenda: `bash infra/scripts/smoke.sh http://localhost:8080`.

**Kryteria akceptacji:**
- [ ] Wdrożenie bez udanego backupu nie startuje.
- [ ] Niepowodzenie smoke testu kończy się przywróceniem poprzedniego tagu i działającą aplikacją.
- [ ] Każdy krok ma limit czasu; wdrożenie nie wisi w nieskończoność.
- [ ] Log wdrożenia nie zawiera sekretów.

**Dowód wykonania (wymagany w PR):**
- Wklejony log wdrożenia na staging z sekwencją krok po kroku i czasami.
- Wklejony log testu negatywnego z automatycznym rollbackiem.
- Wklejony wynik `bash infra/scripts/smoke.sh …` (wszystkie kroki PASS).

**ADR:** ADR-0009 pkt 3 i 10 (sekwencja wdrożenia, backup przed, smoke po, rollback), ADR-0010 pkt 7 (backup przed każdym wdrożeniem).
**Ryzyka / uwagi:** Wdrożenie wymaga dostępu SSH i sekretów ustawionych przez człowieka (AGENTS.md §3) — agent przygotowuje pliki i gotowe polecenia. Rollback obrazu nie cofa migracji bazy — dlatego migracje muszą być kompatybilne wstecz (D-14).

---

## D-11 — Rollback przez tag obrazu

**Cel:** powrót do poprzedniej wersji jest jedną komendą i nie wymaga przebudowy: zmiana `IMAGE_TAG` w `.env` i `docker compose up -d`, z weryfikacją przez smoke test i wpisem do rejestru wdrożeń.

**Kontekst:** ADR-0009 pkt 10 definiuje rollback jako zmianę tagu obrazu; procedura musi być opisana i przetestowana. Rollback jest bezpieczny tylko wtedy, gdy migracje są kompatybilne wstecz (ADR-0009 pkt 8) — dlatego procedura zawiera sprawdzenie, czy nowsza migracja nie usunęła kolumny, której potrzebuje starsza wersja.

**Zależy od:** D-10

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `infra/scripts/rollback.sh` | powrót do wskazanego tagu + smoke test + wpis do rejestru |
| zmień | `docs/architecture/operacje.md` | procedura rollbacku, rejestr wdrożeń i rollbacków |
| zmień | `.github/workflows/deploy.yml` | krok `rollback` dostępny jako `workflow_dispatch` |

**Jak to zrobić (kroki):**
1. `rollback.sh <tag>`: (a) sprawdź, czy obraz z danym tagiem istnieje w rejestrze; (b) zapisz bieżący tag jako wycofany; (c) ustaw `IMAGE_TAG`; (d) `docker compose pull` i `up -d`; (e) poczekaj na healthchecki; (f) uruchom `smoke.sh`; (g) dopisz wpis do rejestru wdrożeń.
2. Rejestr wdrożeń: tabela w `docs/architecture/operacje.md` z kolumnami data, wersja, kto wdrażał, wynik smoke testu, czy był rollback i dlaczego. Bez rejestru nie da się prześledzić, która wersja działała w dniu incydentu.
3. Sprawdzenie kompatybilności migracji: przed rollbackiem uruchom `node scripts/check-migration-compat.mjs --from <nowszy> --to <starszy>` (skrypt oparty na teście z E6/T-07); jeśli nowsza migracja usunęła pole używane przez starszą wersję, rollback wymaga decyzji człowieka (AGENTS.md §13 pkt 2).
4. Rollback bazy NIE jest częścią tego zadania: dane przywraca się z backupu wyłącznie w razie awarii (D-15, D-16) i po decyzji człowieka.
5. Dodaj do `operacje.md` dokładne komendy i oczekiwane wyjście — procedura musi być wykonalna przez juniora o 3:00 w nocy.

**Kontrakt / interfejsy:**
- `infra/scripts/rollback.sh <tag> [--reason "opis"]` — kod 0 sukces, 1 niepowodzenie (skrypt przywraca tag sprzed rollbacku i zgłasza błąd), 2 brak obrazu w rejestrze.
- Rejestr wdrożeń w `docs/architecture/operacje.md`: data, wersja, autor, wynik smoke, rollback (tak/nie), powód.
- Rollback działa wyłącznie przez zmianę tagu obrazu — nie przez `git revert` i nie przez przebudowę na serwerze.

**Testy (obowiązkowe):**
- Test na staging: wdrożenie nowej wersji, następnie rollback do poprzedniej; aplikacja działa po rollbacku, smoke test zielony, wpis w rejestrze obecny.
- Test negatywny: rollback do tagu, którego nie ma w rejestrze, kończy się kodem 2 i nie zmienia działającej wersji.
- Test kompatybilności: rollback po migracji usuwającej kolumnę jest blokowany przez skrypt kompatybilności z czytelnym komunikatem.
- Komenda: `bash infra/scripts/rollback.sh <poprzedni_tag> --reason "test"`.

**Kryteria akceptacji:**
- [ ] Rollback to jedna komenda, bez przebudowy obrazów.
- [ ] Po rollbacku smoke test jest zielony, a wpis w rejestrze wdrożeń istnieje.
- [ ] Rollback po niekompatybilnej migracji jest blokowany z jasnym komunikatem.
- [ ] Procedura jest opisana w `operacje.md` krok po kroku.

**Dowód wykonania (wymagany w PR):**
- Wklejony log rollbacku na staging (przed i po: wersje, wynik smoke).
- Zrzut ekranu tabeli rejestru wdrożeń z wpisem o rollbacku.
- Wklejony komunikat blokady rollbacku po niekompatybilnej migracji.

**ADR:** ADR-0009 pkt 8 i 10 (kompatybilność wstecz migracji, rollback przez tag), ADR-0010 pkt 7 (backup jako droga odtworzenia danych).
**Ryzyka / uwagi:** Rollback aplikacji przy niekompatybilnej migracji jest gorszy niż brak rollbacku — dlatego migracje rozdzielamy na etapy (najpierw dodaj pole, potem wypełnij, usuwaj w kolejnym wydaniu). Nie wykonuj rollbacku na produkcji bez zgody człowieka, jeśli wymaga przywrócenia backupu.

---

## D-12 — Publikacja obrazów do `ghcr.io` (tagi `sha-*` i wersja)

**Cel:** obrazy `api`, `web` i `admin` są budowane raz i publikowane do GitHub Container Registry z trzema tagami: `latest`, `sha-<krótki>` i `v<semver>`; serwer pobiera je z rejestru, nie buduje na miejscu.

**Kontekst:** ADR-0009 pkt 3 wymaga obrazów w `ghcr.io` z tagami `latest` + `sha-<krótki>` + wersją; konsekwencje negatywne przypominają o uprawnieniu `packages: write` w tokenie. Wdrożenie „pull-based” (obraz z rejestru) sprawia, że serwer nie potrzebuje dostępu do kodu źródłowego (ADR-0009, „Neutralne”), co upraszcza bezpieczeństwo.

**Zależy od:** D-02, D-03

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `.github/workflows/release.yml` | budowa i publikacja trzech obrazów przy tagu `v*` |
| zmień | `infra/docker/docker-compose.yml` | obrazy wskazują na `ghcr.io` z `IMAGE_TAG`, bez `build` w produkcji |
| utwórz | `infra/docker/images.md` | tabela obrazów, tagów i sposobu ich użycia |

**Jak to zrobić (kroki):**
1. Wyzwalacz: `push` tagu `v*` (np. `v1.0.0`); workflow buduje trzy obrazy w macierzy (`api`, `web`, `admin`).
2. Uprawnienia: `permissions: contents: read, packages: write`; logowanie do `ghcr.io` przez `GITHUB_TOKEN` (bez dodatkowych sekretów).
3. Tagi dla każdego obrazu: `latest`, `sha-<7 znaków SHA commita>`, `v<wersja bez prefiksu v>`. Tag `latest` służy wyłącznie do szybkiego podglądu/stagingu — produkcja używa tagu wersji albo `sha-*` (D-10).
4. Po publikacji wypisz w podsumowaniu joba dokładne nazwy obrazów i sumy (`docker buildx imagetools inspect`) — to dane wejściowe dla wdrożenia.
5. Sprawdź, że obraz nie zawiera sekretów: skanowanie warstw przez `trivy image --severity HIGH,CRITICAL` (wynik jako artefakt); podatności krytyczne blokują publikację.
6. Nie publikuj obrazów z PR-ów — tylko z tagów; PR buduje obrazy bez pushu (D-06).
7. Utrzymuj repozytorium obrazów w ryzach: usuwanie starych tagów `sha-*` po 90 dniach (`actions/delete-package-versions`) — inaczej rejestr rośnie w nieskończoność.

**Kontrakt / interfejsy:**
- Nazwy obrazów: `ghcr.io/pasjonatprogramowania/ordynariat-api`, `…-web`, `…-admin`.
- Tagi: `latest`, `sha-<7>`, `v<semver>`; produkcja używa tagu wersji lub `sha-*`.
- Sekret wymagany: brak dodatkowego (`GITHUB_TOKEN` z `packages: write`).
- Artefakt: raport `trivy` (JSON) dla każdego obrazu.

**Testy (obowiązkowe):**
- Test publikacji: po utworzeniu tagu `v0.1.0-rc1` wszystkie trzy obrazy są widoczne w rejestrze z trzema tagami (`docker manifest inspect`).
- Test negatywny: obraz z podatnością krytyczną nie zostaje opublikowany, a job kończy się błędem z wypisaniem podatności.
- Test integralności: `docker pull ghcr.io/...:sha-<7>` działa z serwera bez dostępu do repozytorium kodu.
- Komenda: `docker manifest inspect ghcr.io/pasjonatprogramowania/ordynariat-api:v0.1.0-rc1`.

**Kryteria akceptacji:**
- [ ] Trzy obrazy publikowane z tagami `latest`, `sha-*` i wersją.
- [ ] Publikacja wymaga tylko `GITHUB_TOKEN` z `packages: write`.
- [ ] Skanowanie `trivy` blokuje publikację przy podatności krytycznej.
- [ ] Stare tagi `sha-*` są usuwane po 90 dniach.

**Dowód wykonania (wymagany w PR):**
- Wklejony wynik `docker manifest inspect` dla trzech obrazów.
- Zrzut ekranu zakładki Packages z listą tagów.
- Wklejony fragment raportu `trivy` (podsumowanie liczby podatności).

**ADR:** ADR-0009 pkt 3 i 5 (obrazy w `ghcr.io`, przypięte wersje), ADR-0010 (brak sekretów w obrazie).
**Ryzyka / uwagi:** Nie publikuj `latest` jako jedynego tagu — bez tagu wersji nie ma do czego wrócić w rollbacku. Pamiętaj, że usunięcie tagu w rejestrze nie usuwa warstw, jeśli są używane przez inne tagi.

---

## D-13 — Środowisko staging

**Cel:** istnieje drugie, w pełni odseparowane środowisko do testowania wdrożeń, migracji i konfiguracji (CSP, HTTPS, kafelki mapy) przed produkcją — z własną bazą, własnymi sekretami i własną domeną.

**Kontekst:** ADR-0009 pkt 9 przewiduje środowiska `local`, `staging` i `production` na tym samym compose, różniące się zmiennymi. Konsekwencje negatywne ADR-0009 podkreślają, że wdrożenie wymaga serwera i sekretów — bez stagingu każda próba konfiguracji (np. CSP z D-04, migracje z D-14) odbywa się na produkcji, czyli na danych uczestników.

**Zależy od:** D-10

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `infra/docker/docker-compose.staging.yml` | nadpisania dla stagingu (domena, wolumeny, porty) |
| utwórz | `.env.staging.example` | komplet zmiennych dla stagingu bez wartości sekretów |
| zmień | `.github/workflows/deploy.yml` | parametr środowiska (`staging`/`production`) i osobne sekrety |
| zmień | `docs/architecture/operacje.md` | opis środowisk i tego, czego na stagingu nie wolno robić |

**Jak to zrobić (kroki):**
1. `docker-compose.staging.yml`: te same usługi, inna domena (`staging.<domena>`), osobne wolumeny (`pb_data_staging`, `caddy_data_staging`), inne porty hosta (np. `8091` dla API).
2. `.env.staging.example`: `APP_DOMAIN`, `PB_VERSION`, `TZ=UTC`, `SEED_ON_START=true` (na stagingu dane demonstracyjne są potrzebne), `MAIL_*` wskazujące na skrzynkę testową albo atrapę, `IMAGE_TAG`.
3. Deploy na staging: ten sam workflow co produkcja (D-10), ale z sekretami `STAGING_*` i parametrem środowiska; najpierw staging, potem produkcja.
4. Dane na stagingu: wyłącznie fikstury (T-04) i dane z `example.com`; zakaz kopiowania bazy produkcyjnej — nawet zanonimizowanej, bo anonimizacja bez procesu i dokumentacji jest naruszeniem zasady minimalizacji (ADR-0010 pkt 2).
5. Dostęp do stagingu: HTTP Basic Auth w Caddy (albo ograniczenie po adresie IP) — środowisko nie jest publiczne i nie może być indeksowane (nagłówek `X-Robots-Tag: noindex`).
6. Staging ma własny, szyfrowany backup (ta sama procedura co produkcja) — testy odtworzenia (D-17) wykonujemy na stagingu, nie na produkcji.
7. Retencja na stagingu: dane czyszczone co miesiąc przez odtworzenie środowiska od zera — staging nie jest archiwum.

**Kontrakt / interfejsy:**
- Domena: `staging.<APP_DOMAIN>`; oddzielne wolumeny i sekrety (`STAGING_*`).
- Zmienne różniące się od produkcji: `SEED_ON_START=true`, `VITE_APP_ENV=staging`, `IMAGE_TAG` (dowolny tag, także `sha-*` z PR-ów — do testów).
- Zakaz: dane osobowe, kopie bazy produkcyjnej, publiczny dostęp bez autoryzacji.

**Testy (obowiązkowe):**
- Test wdrożenia: tag `v*-rc` wdraża się na staging tą samą procedurą co produkcja (D-10) i przechodzi smoke test.
- Test negatywny: próba dostępu do stagingu bez autoryzacji kończy się 401; baza stagingu nie zawiera żadnego adresu e-mail poza domeną `example.com` (skan T-14).
- Test izolacji: staging nie ma dostępu do wolumenów produkcji (asercja na listę wolumenów w `docker volume ls`).
- Komenda: `docker compose -f infra/docker/docker-compose.staging.yml --env-file .env.staging up -d --build`.

**Kryteria akceptacji:**
- [ ] Staging działa pod własną domeną, z własną bazą i własnymi sekretami.
- [ ] Dostęp jest ograniczony (Basic Auth lub lista adresów) i zablokowany dla robotów.
- [ ] Na stagingu nie ma danych osobowych ani kopii bazy produkcyjnej.
- [ ] Testy odtworzenia backupu wykonują się na stagingu.

**Dowód wykonania (wymagany w PR):**
- Zrzut ekranu działającego stagingu pod własną domeną.
- Wklejony wynik `docker volume ls` (oddzielne wolumeny) i `curl -I` pokazujący 401 bez autoryzacji.
- Wklejony wynik skanu fikstur (T-14) na stagingu.

**ADR:** wymaga nowego ADR-00XX: środowisko staging (gdzie hostowane, kto ma dostęp, polityka danych, koszt) — ADR-0009 pkt 9 wspomina staging jako opcję, ale nie rozstrzyga lokalizacji ani dostępu.
**Ryzyka / uwagi:** Staging bez ograniczenia dostępu staje się publicznym środowiskiem testowym z panelem organizatora. Nie kopiuj bazy produkcyjnej „do testów” — to najczęstszy wyciek danych osobowych w projektach tej skali.

---

## D-14 — Migracje automatyczne i idempotentne przy starcie kontenera

**Cel:** migracje PocketBase wykonują się automatycznie przy starcie kontenera API, są idempotentne i kompatybilne wstecz — dzięki temu wdrożenie nie wymaga ręcznego kroku, a rollback obrazu nie psuje bazy.

**Kontekst:** ADR-0009 pkt 8: migracje uruchamiane przy starcie kontenera (`migrate up` w entrypoincie), muszą być idempotentne i kompatybilne wstecz („najpierw dodaj pole, potem je wypełnij, dopiero w kolejnym wydaniu usuwaj stare”). ADR-0002 pkt 3 wymaga, żeby schema była odtwarzalna z plików `apps/api/migrations/*.js` — ręczna zmiana w panelu `/_/` jest błędem procesu.

**Zależy od:** D-02

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| zmień | `apps/api/entrypoint.sh` | `migrate up` przed `serve`, wypisanie liczby zastosowanych migracji |
| utwórz | `apps/api/migrations/README.md` | zasady pisania migracji (idempotencja, kompatybilność wstecz, zakaz zmian w panelu) |
| zmień | `docs/architecture/operacje.md` | procedura dodawania migracji i sposób weryfikacji po wdrożeniu |
| utwórz | `scripts/check-migration-compat.mjs` | heurystyczna kontrola kompatybilności wstecz (używana też w D-11) |

**Jak to zrobić (kroki):**
1. `entrypoint.sh`: po przygotowaniu katalogu danych uruchom `pocketbase migrate up --dir=/pb/pb_data` i wypisz liczbę zastosowanych migracji; przy błędzie migracji ZAKOŃCZ start kontenera błędem (nie serwuj aplikacji na niespójnym schemacie).
2. Idempotencja: ponowne uruchomienie kontenera nie może zmieniać schematu ani failować — PocketBase śledzi zastosowane migracje, ale każda nowa migracja musi być bezpieczna przy wielokrotnym uruchomieniu (`up`/`down` symetryczne, brak operacji niszczących dane).
3. Zasady migracji w `apps/api/migrations/README.md`: (a) jedna migracja = jedna zmiana; (b) najpierw dodaj pole/kolumnę, potem w osobnym wydaniu wypełnij dane, a usuwanie starych pól dopiero w trzecim wydaniu; (c) nigdy nie zmieniaj nazwy kolekcji w tej samej migracji, w której dodajesz pola; (d) każda migracja ma test na czystej bazie (E6/T-07).
4. `check-migration-compat.mjs`: skanuje pliki migracji i wykrywa wzorce łamiące kompatybilność wstecz: usunięcie pola dodanego w tym samym pliku, zmianę typu pola bez migracji danych, usunięcie kolekcji, zmianę nazwy pola bez kopii. Wynik: lista ostrzeżeń i błąd przy naruszeniu.
5. Backfill danych: jeśli migracja wypełnia nowe pole na istniejących rekordach, rób to partiami (SQLite ma jednego zapisującego — ADR-0002, konsekwencje negatywne) i loguj postęp.
6. Migracje nie mogą zawierać danych osobowych ani odniesień do konkretnych uczestników (ADR-0010 pkt 1).
7. Po wdrożeniu sprawdź w logach kontenera linię z liczbą zastosowanych migracji i porównaj z liczbą plików w `apps/api/migrations/` — rozjazd oznacza problem z obrazem.

**Kontrakt / interfejsy:**
- `entrypoint.sh` wykonuje: przygotowanie katalogu → `migrate up` → (opcjonalny seed) → `serve`; kod wyjścia różny od 0 przy błędzie migracji.
- `node scripts/check-migration-compat.mjs [--base <ref>]` — kod 1 przy naruszeniu kompatybilności, lista naruszeń na wyjściu.
- Zasady migracji opisane w `apps/api/migrations/README.md` i linkowane z `docs/architecture/operacje.md`.

**Testy (obowiązkowe):**
- `tests/integration/migrations/idempotency.integration.spec.ts`: restart kontenera dwa razy nie zmienia schematu i nie kończy się błędem (uzupełnienie E6/T-07).
- `tests/unit/migrations/compat.spec.ts`: skrypt kompatybilności wykrywa usunięcie pola dodanego w tej samej migracji, a nie zgłasza fałszywego alarmu dla dodania nowego pola.
- Test negatywny: migracja z błędem składni zatrzymuje start kontenera (kod wyjścia różny od 0), a healthcheck pozostaje `unhealthy`.
- Komenda: `npm run test:integration -- migrations`, `node scripts/check-migration-compat.mjs`.

**Kryteria akceptacji:**
- [ ] Start kontenera wykonuje migracje automatycznie; przy błędzie migracji kontener nie startuje.
- [ ] Powtórny start nie zmienia schematu (idempotencja).
- [ ] Skrypt kompatybilności blokuje migracje usuwające pola używane przez poprzednią wersję.
- [ ] Zasady migracji są opisane i linkowane z dokumentacji operacyjnej.

**Dowód wykonania (wymagany w PR):**
- Wklejone logi startu kontenera z liczbą zastosowanych migracji (dwa starty pod rząd).
- Wklejony wynik `node scripts/check-migration-compat.mjs` (brak naruszeń).
- Wklejony log z nieudanym startem po celowo zepsutej migracji.

**ADR:** ADR-0009 pkt 8 (migracje automatyczne, idempotentne, kompatybilne wstecz), ADR-0002 pkt 3 (schema wyłącznie z migracji), ADR-0002 (partie zapisów przy jednym zapisującym).
**Ryzyka / uwagi:** Migracja, która usuwa kolumnę, jest nieodwracalna przy rollbacku obrazu — dlatego usuwanie pól to osobne wydanie i wymaga zgody człowieka (AGENTS.md §13 pkt 2). Nie zmieniaj schematu przez panel `/_/` nawet „na chwilę”: różnica między panelem a migracjami jest niewidoczna do następnego wdrożenia.

---

## D-15 — Skrypt backupu: Backups API, `sqlite3 .backup` i `rsync storage/`

**Cel:** skrypt `backup.sh` tworzy spójną kopię bazy i plików, korzystając z wbudowanego Backups API PocketBase, z awaryjną ścieżką `sqlite3 .backup` oraz kopią katalogu `storage/` przez `rsync`; wynik trafia do katalogu z datą i jest weryfikowany.

**Kontekst:** ADR-0010 pkt 7 wymaga codziennego backupu `pocketbase backup` z retencją 7 dniowych + 4 tygodniowych + 12 miesięcznych oraz kopii zapasowej wolumenu; ADR-0009 pkt 3 wymaga backupu przed każdym wdrożeniem. Wolumen `pb_data` zawiera bazę SQLite, logi, backupy i klucz podpisu tokenów (ADR-0002 pkt 2) — backup bez klucza podpisu jest bezużyteczny, bo unieważnia wszystkie sesje. Katalog `storage/` zawiera pliki wgrane przez organizatora (dokumenty, zdjęcia) i musi być kopiowany osobno.

**Zależy od:** D-01, D-14

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `infra/scripts/backup.sh` | trzy ścieżki kopiowania, weryfikacja, wpis do logu |
| utwórz | `infra/scripts/lib/backup-common.sh` | wspólne funkcje (nazwy plików, blokada, logowanie, kody wyjścia) |
| zmień | `docs/architecture/operacje.md` | procedura backupu, harmonogram i sposób weryfikacji |
| utwórz | `infra/docker/docker-compose.backup.yml` | jednorazowy kontener z `sqlite3` i `rsync` dla ścieżki awaryjnej |

**Jak to zrobić (kroki):**
1. Ścieżka podstawowa (Backups API): `curl -X POST -H "Authorization: ..." http://127.0.0.1:8090/api/backups` — PocketBase tworzy spójny backup bazy bez zatrzymywania usługi; następnie skopiuj plik z wolumenu i zapisz jego sumę kontrolną.
2. Ścieżka awaryjna (`sqlite3 .backup`): gdy API nie odpowiada, użyj `sqlite3 /pb/pb_data/data.db ".backup /backup/data-<data>.db"` w kontenerze z `sqlite3`; ta ścieżka wymaga sprawdzenia integralności (`PRAGMA integrity_check`) i jest traktowana jako awaryjna, nie domyślna.
3. Pliki: `rsync -a --delete /pb/pb_data/storage/ /backup/storage/` — kopia katalogu plików wgranych przez organizatora; `--delete` tylko w obrębie katalogu docelowego backupu (nigdy w źródle).
4. Klucz podpisu tokenów i konfiguracja PocketBase: kopia całego katalogu `pb_data` (poza `data.db`, które już skopiowaliśmy) — bez tego odtworzenie unieważni sesje i wymusi ponowne logowanie wszystkich (ADR-0002 pkt 2).
5. Blokada: `flock` na pliku blokady, żeby dwa równoległe backupy (harmonogram + wdrożenie z D-10) się nie nakładały.
6. Weryfikacja: po skopiowaniu sprawdź rozmiar (> 0), sumę kontrolną i możliwość otwarcia bazy (`PRAGMA integrity_check` musi zwrócić `ok`). Backup, którego nie da się otworzyć, nie jest backupem.
7. Log: zapis do `/var/log/ordynariat/backup.log` (czas, rozmiar, suma, wynik) oraz wpis stanu do pliku `/backup/last-backup.json` czytanego przez monitoring (D-18).
8. Kody wyjścia: 0 sukces, 1 błąd kopiowania, 2 błąd weryfikacji, 3 blokada zajęta (kolejny przebieg pominięty). Kod 3 nie jest błędem krytycznym, ale musi być widoczny w logu.
9. Uprawnienia: pliki backupu `600`, katalog `700`; skrypt nie wypisuje na standardowe wyjście zawartości plików ani sekretów.

**Kontrakt / interfejsy:**
- `infra/scripts/backup.sh [--mode api|sqlite] [--dest <katalog>]` — kody wyjścia 0/1/2/3 jak wyżej.
- Struktura katalogu docelowego: `<dest>/<RRRR-MM-DD_HHMM>/data.db`, `storage/`, `pb_data-extra/`, `manifest.json` (rozmiary i sumy kontrolne).
- `/backup/last-backup.json`: `{ finishedAt, sizeBytes, mode, integrityOk }` — używane przez monitoring.
- Harmonogram: codziennie o 02:00 UTC (`TZ=UTC`, ADR-0003 pkt 2) + przed każdym wdrożeniem.

**Testy (obowiązkowe):**
- `tests/integration/backup/backup.integration.spec.ts`: (a) backup w trybie `api` tworzy katalog z `data.db`, `storage/` i `manifest.json`; (b) `PRAGMA integrity_check` zwraca `ok`; (c) `last-backup.json` zawiera poprawny znacznik czasu.
- Test awaryjny: przy zatrzymanym API backup w trybie `sqlite` nadal tworzy spójną kopię, a manifest oznacza tryb awaryjny.
- Test negatywny: brak miejsca na dysku kończy się kodem 1, a nie „sukcesem” z pustym plikiem; próba uruchomienia dwóch backupów równolegle kończy drugi kodem 3.
- Komenda: `bash infra/scripts/backup.sh --mode api`.

**Kryteria akceptacji:**
- [ ] Backup obejmuje bazę, `storage/` i pozostałe pliki z `pb_data` (w tym klucz podpisu).
- [ ] Każdy backup jest weryfikowany (rozmiar + suma + integralność bazy) i ma manifest.
- [ ] Równoległe uruchomienia nie nakładają się (blokada).
- [ ] Stan ostatniego backupu jest czytelny dla monitoringu w `last-backup.json`.

**Dowód wykonania (wymagany w PR):**
- Wklejony log przebiegu `backup.sh` z rozmiarem, sumą i wynikiem integralności.
- Zrzut ekranu katalogu backupu ze strukturą i manifestem.
- Wklejony wynik dwóch równoległych uruchomień (jeden kod 0, drugi kod 3).

**ADR:** ADR-0010 pkt 7 (backup codzienny, dwa miejsca), ADR-0002 pkt 2 (wolumen z kluczem podpisu), ADR-0009 pkt 3 (backup przed wdrożeniem).
**Ryzyka / uwagi:** Backup bez klucza podpisu tokenów odtwarza bazę, ale wylogowuje wszystkich — dlatego kopiujemy cały katalog `pb_data`. Nie zapisuj backupów w katalogu repozytorium ani w wolumenie, który sam jest przedmiotem backupu.

---

## D-16 — Szyfrowanie i retencja backupów (age, 7 dni / 4 tygodnie / 12 miesięcy)

**Cel:** każdy backup jest szyfrowany kluczem publicznym (age) przed opuszczeniem serwera, a polityka retencji utrzymuje 7 kopii dziennych, 4 tygodniowe i 12 miesięcznych; stare kopie są usuwane automatycznie i raportowane.

**Kontekst:** ADR-0010 pkt 7 wymaga szyfrowania (`age` lub `gpg`) przed wysłaniem poza serwer, retencji 7 dniowych + 4 tygodniowych + 12 miesięcznych oraz trzymania kopii w dwóch miejscach (serwer + magazyn zewnętrzny zgodny z RODO w UE, niepubliczny). ADR-0010 pkt 8 wskazuje jawnie przyjęty dług: SQLite nie szyfruje bazy, więc ochronę danych w spoczynku realizuje szyfrowanie wolumenu i backupów.

**Zależy od:** D-15

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| zmień | `infra/scripts/backup.sh` | szyfrowanie `age` po weryfikacji, zapis `.age` obok manifestu |
| utwórz | `infra/scripts/retention.sh` | rotacja 7/4/12 z raportem usuniętych kopii |
| utwórz | `infra/scripts/restore.sh` | odszyfrowanie i odtworzenie (używane w D-17) |
| zmień | `docs/architecture/operacje.md` | polityka retencji, miejsce klucza prywatnego, procedura odtworzenia |

**Jak to zrobić (kroki):**
1. Klucze: wygeneruj parę `age-keygen`; klucz PUBLICZNY trafia na serwer (do szyfrowania), klucz PRYWATNY jest przechowywany poza serwerem (menedżer haseł / sprzętowy nośnik) i **nigdy** nie trafia do repozytorium ani do obrazu (AGENTS.md §5).
2. Szyfrowanie: `tar -czf - <katalog_backupu> | age -r <klucz_publiczny> -o <katalog>.tar.gz.age`; plik `.age` zastępuje nieszyfrowany katalog, a nieszyfrowane dane są usuwane z serwera po weryfikacji (przy użyciu `shred` albo `rm` na wolumenie szyfrowanym).
3. Kopie w dwóch miejscach: po zaszyfrowaniu wyślij plik do magazynu zewnętrznego w UE (`rclone`/`restic`/S3-kompatybilny w regionie UE) — wybór dostawcy wymaga nowego ADR-00xa; do czasu jego zatwierdzenia druga kopia pozostaje na odłączonym nośniku/innym serwerze w tej samej lokalizacji.
4. Retencja (`retention.sh`): 7 ostatnich kopii dziennych, 4 tygodniowe (z poniedziałku), 12 miesięcznych (z pierwszego dnia miesiąca); pozostałe kopie są usuwane po weryfikacji, że istnieje kopia nowsza i że kopia archiwalna jest odczytywalna.
5. Raport przed usunięciem: `retention.sh --dry-run` wypisuje listę plików do usunięcia; uruchomienie na produkcji wymaga, żeby tryb `--dry-run` był uruchamiany wcześniej w harmonogramie i jego wynik trafiał do logu.
6. Każda kopia ma plik `manifest.json` (data, rozmiar, suma SHA256, tryb, wersja aplikacji i wersja migracji) — bez tego nie wiadomo, którą wersję odtwarzamy.
7. Sprawdź szyfrowanie: próba odczytu pliku `.age` bez klucza prywatnego musi zakończyć się błędem; to test negatywny wykonywany w CI na pliku testowym.
8. Nie loguj nazwy klucza prywatnego ani jego zawartości; w logach pojawia się wyłącznie identyfikator klucza publicznego (np. `age1...` skrócony).

**Kontrakt / interfejsy:**
- `infra/scripts/retention.sh [--dry-run]` — kod 0 sukces, 1 błąd, 2 naruszenie polityki (np. brak wymaganej kopii tygodniowej).
- `infra/scripts/restore.sh <plik.age> --dest <katalog>` — odszyfrowanie i rozpakowanie; używane w D-17.
- Nazewnictwo kopii: `backup-<RRRR-MM-DD_HHMM>-<daily|weekly|monthly>.tar.gz.age`.
- Klucz publiczny w `infra/age/recipient.txt` (bezpieczny do wersjonowania), klucz prywatny wyłącznie poza repozytorium i poza serwerem produkcyjnym.

**Testy (obowiązkowe):**
- `tests/integration/backup/encryption.integration.spec.ts`: (a) backup po szyfrowaniu nie zawiera czytelnego nagłówka SQLite (`SQLite format 3`) ani nazw plików organizatora; (b) odszyfrowanie kluczem prywatnym odtwarza plik identyczny z oryginałem (suma SHA256).
- Test retencji (fałszywy zegar): po 30 dniach symulowanych kopii pozostaje 7 dziennych, 4 tygodniowe i 12 miesięcznych; `--dry-run` nie usuwa niczego.
- Test negatywny: brak klucza prywatnego przy próbie odtworzenia kończy się czytelnym błędem i kodem 1; próba odczytu `.age` bez klucza nie ujawnia danych.
- Komenda: `bash infra/scripts/retention.sh --dry-run`, `bash infra/scripts/restore.sh <plik> --dest /tmp/restore-test`.

**Kryteria akceptacji:**
- [ ] Każdy backup opuszczający serwer jest zaszyfrowany kluczem publicznym.
- [ ] Klucz prywatny nie występuje w repozytorium, obrazie ani na serwerze produkcyjnym.
- [ ] Retencja utrzymuje dokładnie 7/4/12 kopii i raportuje usunięcia przed ich wykonaniem.
- [ ] Manifest każdej kopii zawiera wersję aplikacji i wersję migracji.

**Dowód wykonania (wymagany w PR):**
- Wklejony wynik `bash infra/scripts/retention.sh --dry-run` (lista kopii i plan usunięcia).
- Wklejony wynik odszyfrowania i porównania sum SHA256 (kopia = oryginał).
- Wklejony wynik testu negatywnego: odczyt `.age` bez klucza kończy się błędem.

**ADR:** ADR-0010 pkt 7 i 8 (szyfrowanie backupów, dwa miejsca, przyjęty dług braku szyfrowania bazy), ADR-0009 pkt 4 (sekrety poza repozytorium). Wybór zewnętrznego magazynu kopii wymaga nowego ADR-00XX.
**Ryzyka / uwagi:** Utrata klucza prywatnego oznacza utratę wszystkich backupów — klucz musi być zdeponowany w dwóch miejscach poza serwerem i sprawdzony w teście odtworzenia (D-17). Szyfrowanie bez testu odtworzenia to iluzja bezpieczeństwa.

---

## D-17 — Kwartalny test odtworzenia backupu oraz Dependabot, CodeQL i skanowanie sekretów

**Cel:** odtworzenie backupu jest testowane co kwartał na osobnym środowisku i rejestrowane, a zależności, kod i sekrety są skanowane automatycznie — wyniki blokują merge przy podatnościach wysokich i przy wykryciu sekretu.

**Kontekst:** ADR-0010 pkt 7 wymaga, żeby restore był testowany co kwartał, a procedura i wynik zapisywane w `docs/architecture/operacje.md`. ADR-0009 pkt 7 wymaga Dependabota (npm, Docker, GitHub Actions) i CodeQL dla JS/TS, a pkt 4 — skanowania sekretów w commitach. RODO (docs/architecture/rodo.md §7) odwołuje się do testu odtworzenia jako środka bezpieczeństwa. Bez tych trzech elementów w jednym zadaniu bramka bezpieczeństwa jest niekompletna: braki w zależnościach i wyciekły sekret to najczęstsze realne incydenty.

**Zależy od:** D-16, D-06

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `infra/scripts/restore-test.sh` | pełny test odtworzenia na środowisku tymczasowym + wpis do rejestru |
| utwórz | `.github/dependabot.yml` | aktualizacje npm, Docker i GitHub Actions, tygodniowo, z grupowaniem |
| utwórz | `.github/workflows/codeql.yml` | analiza CodeQL dla JavaScript/TypeScript |
| utwórz | `.gitleaks.toml` | konfiguracja skanu sekretów |
| zmień | `.github/workflows/ci.yml` | job `secrets` (gitleaks) i `audit` (npm audit) |
| zmień | `docs/architecture/operacje.md` | rejestr testów odtworzenia (data, plik, wynik, czas odtworzenia) |

**Jak to zrobić (kroki):**
1. `restore-test.sh`: (a) pobierz najnowszy backup; (b) odszyfruj go kluczem prywatnym; (c) uruchom tymczasowy stos na odseparowanych wolumenach (port `8092`, własna nazwa projektu compose); (d) wykonaj smoke test na odtworzonej bazie (logowanie OTP na konto testowe, pobranie listy uczestników przez konto organizatora, sprawdzenie liczby rekordów); (e) zmierz czas odtworzenia; (f) usuń środowisko tymczasowe; (g) dopisz wpis do rejestru w `docs/architecture/operacje.md`.
2. Harmonogram: raz na kwartał, zadanie zaplanowane (calendarium w `operacje.md`) plus uruchomienie ręczne przed każdym większym wdrożeniem migracji.
3. Dependabot: `npm` (katalog główny, tygodniowo, grupowanie `minor` i `patch`), `docker` (obrazy w `infra/docker/`), `github-actions`; osobne wpisy dla `apps/web` i `apps/admin` nie są potrzebne, bo lockfile jest jeden (ADR-0001 pkt 5).
4. CodeQL: analiza `javascript-typescript` na `pull_request`, `push` na `master` i tygodniowo; wyniki blokują merge przy podatnościach o wadze `high` i `critical` (ustawienie w ustawieniach repozytorium — D-08).
5. Gitleaks: job `secrets` uruchamiany na każdym PR (zakres commitów) i na `master`; przy wykryciu sekretu job failuje, a komunikat podaje plik i rodzaj wzorca (bez wypisywania wartości). Historia repozytorium nie jest przepisywana automatycznie — sekret w historii wymaga decyzji człowieka i rotacji (AGENTS.md §3.5).
6. `npm audit --audit-level=high` w jobie `audit`: podatność wysoka lub krytyczna blokuje merge; podatności umiarkowane są raportowane jako ostrzeżenie, ale muszą mieć issue z terminem.
7. Uzupełnienie: Dependabot nie obejmuje binarki PocketBase — jej przegląd należy do D-18.
8. Powiadomienia o wynikach: alert CodeQL i Dependabot trafiają do tego samego kanału co alerty monitoringu (D-18), żeby nie ginęły.

**Kontrakt / interfejsy:**
- `infra/scripts/restore-test.sh [--backup <plik.age>] [--keep]` — kod 0 sukces, 1 niepowodzenie odtworzenia, 2 brak klucza prywatnego.
- Rejestr testów odtworzenia w `docs/architecture/operacje.md`: data, plik, czas odtworzenia, liczba rekordów, wynik smoke testu, osoba wykonująca.
- Nazwy jobów: `secrets`, `audit`, `codeql` (`codeql` jako osobny workflow); wymagane checki aktualizowane w D-08.
- Konfiguracje: `.github/dependabot.yml`, `.github/workflows/codeql.yml`, `.gitleaks.toml`.

**Testy (obowiązkowe):**
- Test odtworzenia (wykonywany kwartalnie i w PR na `restore-test.sh`): odtworzenie z najnowszego backupu kończy się sukcesem, smoke test zielony, liczba rekordów zgodna z manifestem.
- Test negatywny 1: uszkodzony plik backupu (obcięty `.age`) kończy się kodem 1 z komunikatem, bez częściowo odtworzonego środowiska.
- Test negatywny 2: commit z ciągiem wyglądającym jak klucz API (fixture testowy) powoduje czerwony job `secrets`; podniesiona wersja zależności z podatnością wysoką powoduje czerwony job `audit`.
- Komenda: `bash infra/scripts/restore-test.sh`, `npx gitleaks detect --config .gitleaks.toml`, `npm audit --audit-level=high`.

**Kryteria akceptacji:**
- [ ] Test odtworzenia wykonuje się co kwartał i ma wpis w rejestrze (data, czas, wynik).
- [ ] Dependabot obejmuje npm, Docker i GitHub Actions z tygodniowym harmonogramem.
- [ ] CodeQL działa dla JS/TS, a podatności wysokie blokują merge.
- [ ] Skan sekretów blokuje PR przy trafieniu i nie wypisuje wartości sekretu.

**Dowód wykonania (wymagany w PR):**
- Wklejony log `restore-test.sh` z czasem odtworzenia i wynikiem smoke testu oraz wpis w rejestrze.
- Zrzut ekranu zielonych jobów `secrets`, `audit` i `codeql`.
- Wklejony przebieg po celowym dodaniu fałszywego sekretu (czerwony job, wartość zamaskowana).

**ADR:** ADR-0010 pkt 7 (test odtworzenia co kwartał), ADR-0009 pkt 4 i 7 (skanowanie sekretów, Dependabot, CodeQL), AGENTS.md §3.5 (sekret w historii = rotacja).
**Ryzyka / uwagi:** Test odtworzenia na produkcji jest zabroniony — użyj stagingu (D-13). Automatyczne aktualizacje Dependabota nie mogą być mergowane bez przejścia testów: podniesienie wersji PocketBase wymaga przeglądu (D-18), a podniesienie Vuetify sprawdzenia wizualnego.

---

## D-18 — Monitoring, alerty i runbook oraz cykliczny przegląd wydań PocketBase

**Cel:** system jest obserwowalny (uptime, błędy 5xx, miejsce na dysku, stan backupu), alerty trafiają do człowieka, a runbook opisuje reakcję na każdy alert; wydania PocketBase są przeglądane cyklicznie, bo Dependabot nie obejmuje binarek.

**Kontekst:** ADR-0009 pkt 1 i 3 wymagają smoke testu i powiadomienia o wyniku wdrożenia; ADR-0010 pkt 7 wymaga wiedzy o stanie backupów. Prototyp nie ma żadnej obserwowalności — `console.*` nie występuje ani razu (`docs/recon/01-frontend-audit.md`, dług techniczny poz. 18), więc awaria jest zauważana dopiero przez użytkownika. Wybór dostawcy monitoringu wymaga ADR-a (usługa zewnętrzna, przetwarzanie danych, koszt).

**Zależy od:** D-10, D-15

**Pliki do zmiany:**
| Akcja | Ścieżka | Co się zmienia |
| --- | --- | --- |
| utwórz | `infra/scripts/healthcheck.sh` | lokalne sprawdzenie stanu (API, wolne miejsce, wiek backupu) |
| utwórz | `.github/workflows/pocketbase-watch.yml` | cotygodniowe sprawdzenie nowych wydań PocketBase |
| zmień | `docs/architecture/operacje.md` | runbook: alert → diagnoza → reakcja → eskalacja |
| zmień | `infra/caddy/Caddyfile` | logi w formacie `json` (używa ich monitoring) |

**Jak to zrobić (kroki):**
1. `healthcheck.sh`: sprawdza `GET /healthz` (kod i czas odpowiedzi), `GET /api/health`, wolne miejsce na dysku, wiek ostatniego backupu (z `/backup/last-backup.json`) i liczbę odpowiedzi 5xx z ostatniej godziny (z logów Caddy). Wynik: kod 0 (ok), 1 (ostrzeżenie), 2 (krytyczny) + czytelny opis.
2. Alerty i progi: brak odpowiedzi `/healthz` przez 2 minuty → krytyczny; wolne miejsce < 15% → ostrzeżenie, < 5% → krytyczny; brak backupu od 26 godzin → krytyczny; błędy 5xx > 1% żądań w godzinie → ostrzeżenie; nieudane wdrożenie → krytyczny (z D-10).
3. Kanał alertów: e-mail na adres administratora + (opcjonalnie) webhook do dostawcy monitoringu; wybór dostawcy wymaga nowego ADR-00XX (usługa zewnętrzna, lokalizacja przetwarzania danych, koszt). Do czasu ADR-a alerty działają lokalnie (cron + `mail`/webhook), a stan jest widoczny w panelu `/admin/statystyki` (E3-13).
4. Runbook w `docs/architecture/operacje.md`: dla każdego alertu sekcja „co to znaczy”, „jak sprawdzić”, „jak naprawić”, „kiedy eskalować do człowieka”. Konkretne komendy, nie ogólniki.
5. Alerty nie mogą zawierać danych osobowych ani kodów OTP — wyłącznie identyfikatory techniczne (ADR-0010 pkt 9).
6. `pocketbase-watch.yml`: raz w tygodniu pobierz listę wydań PocketBase i porównaj z `PB_VERSION`; przy nowszym wydaniu utwórz issue z etykietą `zaleznosci` i podsumowaniem zmian (utworzenie issue wymaga zgody człowieka — AGENTS.md §3; workflow może przygotować treść i zatrzymać się na kroku wymagającym zgody).
7. Aktualizacja `PB_VERSION`: (a) przeczytaj informacje o wydaniu, (b) zaktualizuj wersję i sumę SHA256 (D-02), (c) uruchom testy integracyjne (E6/T-06 do T-09), (d) wdróż na staging (D-13), (e) wdróż na produkcję (D-10).
8. Powiadomienie o wyniku wdrożenia (D-10) trafia tym samym kanałem co alerty — jedno miejsce, w którym człowiek sprawdza stan systemu.

**Kontrakt / interfejsy:**
- `infra/scripts/healthcheck.sh` — kody wyjścia 0/1/2; wypisuje jednolinijkowe podsumowanie (stan, wartości progowe).
- Progi alertów w jednym pliku: `infra/monitoring/thresholds.json` (zmiana progu widoczna w diffie).
- Runbook: sekcje per alert w `docs/architecture/operacje.md`; każda z komendami i kryterium eskalacji.
- `.github/workflows/pocketbase-watch.yml` — tygodniowo, porównanie `PB_VERSION` z najnowszym wydaniem.

**Testy (obowiązkowe):**
- `tests/integration/monitoring/healthcheck.integration.spec.ts`: (a) przy zatrzymanym API skrypt zwraca 2 i wypisuje „brak odpowiedzi /healthz”; (b) przy wolnym dysku poniżej progu zwraca 1; (c) przy świeżym backupie zwraca 0.
- Test negatywny: alert nie zawiera adresu e-mail ani numeru telefonu uczestnika (asercja na treść komunikatu); brak pliku `last-backup.json` jest traktowany jako krytyczny, nie jako „brak danych”.
- Test progu: zmiana progu w `thresholds.json` wpływa na wynik bez zmiany kodu skryptu.
- Komenda: `bash infra/scripts/healthcheck.sh; echo "exit: 0/1/2"`.

**Kryteria akceptacji:**
- [ ] Cztery typy alertów (uptime, dysk, backup, 5xx) działają i mają progi w jednym pliku.
- [ ] Każdy alert ma sekcję w runbooku z komendami diagnostycznymi.
- [ ] Alerty nie zawierają danych osobowych.
- [ ] Przegląd wydań PocketBase działa tygodniowo i pokazuje różnicę względem `PB_VERSION`.

**Dowód wykonania (wymagany w PR):**
- Wklejony wynik `healthcheck.sh` w trzech stanach (ok, ostrzeżenie, krytyczny).
- Zrzut ekranu otrzymanego alertu (bez danych osobowych).
- Wklejony fragment runbooka dla alertu „brak backupu” i wynik `pocketbase-watch`.

**ADR:** wymaga nowego ADR-00XX: dostawca monitoringu i alertów (zakres danych, lokalizacja przetwarzania, koszt) — do czasu zatwierdzenia monitoring działa lokalnie (cron + e-mail/webhook). Pozostałe elementy: ADR-0009 pkt 3 (powiadomienie o wdrożeniu), ADR-0010 pkt 7 i 9 (stan backupów, brak danych osobowych w logach).
**Ryzyka / uwagi:** Alert, który nie ma odbiorcy i runbooka, jest gorszy niż jego brak — usypia czujność. Nie wysyłaj alertów SMS-em ani e-mailem zawierającym treść rekordów. Aktualizacja PocketBase to zmiana backendu: nigdy nie wdrażaj jej bez testów integracyjnych na stagingu.



