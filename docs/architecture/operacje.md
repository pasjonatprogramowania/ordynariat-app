# Operacje — wdrożenie, backup, odzyskiwanie

> Runbook dla osoby utrzymującej system. Każda procedura jest **wykonywalna** —
> jeśli czegoś tu nie ma, to znaczy, że procedura nie istnieje i trzeba ją dopisać.
> Realizuje [ADR-0009](../adr/0009-cicd-github-actions.md) i [ADR-0010](../adr/0010-lokalizacja-bezpieczenstwo-danych.md).

## 1. Porty i adresy

> Zweryfikowano: 2026-10-25 · 38552d8 · deweloper

| Usługa | Port lokalny | Ścieżka produkcyjna |
| --- | --- | --- |
| Caddy (wejście) | 8080 | `https://<domena>/` |
| Aplikacja pielgrzyma | — | `/` |
| Panel organizatora | — | `/admin/` |
| API PocketBase | 8090 | `/api/` |
| Panel diagnostyczny PocketBase | 8090 | **niedostępny publicznie** (tylko przez SSH tunnel) |
| Icecast (transmisja mszy) | — (tylko sieć Dockera, `icecast:8000`) | `/live/msza.mp3` przez Caddy |

> Panel `/_/` **nie może** być wystawiony na świat. Daje pełny dostęp do bazy.
> W `Caddyfile` ma jawne `respond 404` (zadanie `D-04`).

## 2. Wdrożenie

> Zweryfikowano: 2026-10-26 · 31a4bad · utrzymujący system

### 2.1 Przed tagiem: wpis w CHANGELOG i release notes

Zanim utworzysz tag wydania, dopisz wpis w `CHANGELOG.md` i przygotuj release notes
według konwencji z zadania N-10. Pliki `CHANGELOG.md` i `scripts/changelog.mjs`
powstają równolegle w N-10 — do tego czasu wpis zrób ręcznie: data, lista zmian
pogrupowana (dodane / poprawione / bezpieczeństwo), numer tagu. Wydanie bez wpisu
w changelogu jest niekompletne — organizator nie dowie się, co się zmieniło.

### 2.2 Wdrożenie standardowe (z CI)

```bash
# 1. Utwórz tag — to uruchamia workflow deploy
git tag -a v0.2.0 -m "Wydanie 0.2.0"
git push origin v0.2.0     # WYMAGA ZGODY CZŁOWIEKA
```

Workflow (`.github/workflows/deploy.yml`) wykonuje po kolei:

1. **bramka `gate`**: waliduje tag regexem (`vX.Y.Z[-suffix]` albo `sha-<hex>`),
   czeka na **zielone CI dla commita** (push na master) i na udany
   `release.yml` — czyli build, skan Trivy i push obrazów. Brak któregoś
   warunku = brak SSH do serwera,
2. `release.yml` buduje obrazy lokalnie, skanuje je Trivy (HIGH/CRITICAL) i
   dopiero po pozytywnym skanie publikuje do `ghcr.io` z tagami
   `sha-<krótki>` i `v0.2.0`; tag wersji jest niezmienny (ponowne wydanie
   `vX.Y.Z` jest odrzucane),
3. SSH na serwer przekazuje tag i `BASE_URL` przez **stdin/env** (nie przez
   treść polecenia) i wywołuje `infra/scripts/deploy.sh` (D-10),
4. `deploy.sh` czeka na obrazy w ghcr.io, wykonuje **backup bazy**
   (`infra/scripts/backup.sh`, Z-17), `pull`, `up -d`, healthcheck,
5. **smoke test** (`infra/scripts/smoke.sh`, D-10) — na produkcji read-only,
   bez OTP,
6. przy niepowodzeniu — **automatyczny rollback** przez `rollback.sh`
   (kontrola migracji, spójny `IMAGE_TAG`, smoke).

Wdrożenia tego samego środowiska są serializowane (`concurrency`,
`cancel-in-progress: false`). Środowisko `production` ma ochronę environment
(wymaganych recenzentów ustawia człowiek w panelu GitHub). Wynik trafia do
podsumowania runa; opcjonalny webhook to sekret `DEPLOY_NOTIFY_WEBHOOK`.

### 2.3 Wdrożenie ręczne (awaryjne)

```bash
ssh deploy@<serwer>
cd /srv/ordynariat
docker login ghcr.io                      # obraz prywatny; token z packages:read
DEPLOY_ENV=production BASE_URL=https://<domena> \
  ./infra/scripts/deploy.sh v0.2.0
```

`deploy.sh` sam wykonuje backup (przez `infra/scripts/backup.sh`, Z-17), czeka
na obrazy w ghcr.io (maks. 10 min), zmienia `IMAGE_TAG`, robi `pull`/`up -d`,
czeka na healthcheck i uruchamia smoke test. Brak backupu = kod 2 i brak zmian.

Wymagania hosta wdrożeniowego (bez nich deploy kończy się błędem):

- `docker` + `docker compose`, `curl`, `sqlite3`, `age`, `rsync`,
- `docker login ghcr.io` (obraz jest prywatny; token z `packages:read`),
- dostęp do wolumenu `/var/lib/docker/volumes/pb_data/_data` (backup i restore),
- `.env` z `IMAGE_TAG` i pozostałymi kluczami produkcyjnymi.

### 2.4 Rollback

```bash
DEPLOY_ENV=production BASE_URL=https://<domena> \
  ./infra/scripts/rollback.sh v0.1.0 --reason "regresja po v0.2.0"
# skrypt: sprawdza obraz i kompatybilność migracji, zmienia IMAGE_TAG,
# podnosi stack, robi smoke test; przy błędzie przywraca wersję sprzed rollbacku.
```

**Rollback kodu nie cofa migracji bazy.** Migracje muszą być zgodne wstecz
(dodaj pole → wypełnij → dopiero w kolejnym wydaniu usuwaj stare). Jeśli wydanie
zawiera migrację nieodwracalną, rollback wymaga odtworzenia backupu — patrz § 4.

`rollback.sh` akceptuje obraz obecny lokalnie (nie wymaga wtedy rejestru) i uruchamia
kontrolę migracji przez Node, a gdy serwer go nie ma - w kontenerze bieżącego obrazu
API (`--entrypoint node`). Gdy brakuje także obrazu bieżącej wersji (np. deploy
przerwał się przed pobraniem nowego), kontrola używa obrazu docelowego, a nie
pomija sprawdzenia. Dzięki temu rollback działa na serwerze, na którym jest
tylko Docker. Automatyczny rollback w `deploy.sh` idzie tą samą ścieżką
(`rollback.sh`), więc nie omija kontroli migracji ani nie zostawia `.env`
niezgodnego z kontenerami.

### 2.5 Smoke test — co dokładnie sprawdza

| # | Sprawdzenie | Oczekiwany wynik |
| --- | --- | --- |
| 1 | `GET /healthz` | `200`, treść `ok` |
| 2 | `GET /` | `200`, zawiera `<div id="app">` |
| 3 | `GET /admin/` | `200` |
| 4 | `GET /api/health` | `200` |
| 5 | `POST /api/collections/users/request-otp` z unikalnym adresem `smoke-<czas>-<pid>@example.com` — **tylko przy `SMOKE_OTP=1`** | `200 {"otpId":...}` (PocketBase 0.40.5; bez kodu OTP - patrz `auth-kontrakt.md` § 3). Unikalny adres omija limit OTP per e-mail przy kolejnych smoke testach |
| 6 | `GET /api/collections/songs/records` | `200`, `Content-Type: application/json` |
| 7 | głęboki link `/spiewnik/barka` | `200` (fallback SPA działa) |
| 8 | `GET /_/` | `404` (panel diagnostyczny zablokowany) |
| 9 | `GET /live/msza.mp3` bez biletu — **tylko przy `SMOKE_LIVE_MASS=1`** | `401`/`403` — Icecast żyje i odrzuca (ADR-0105). `502`/`404` znaczy, że usługa `icecast` nie działa albo Caddy nie ma trasy |
| 10 | `GET /api/ordynariat/live-mass/status` — **tylko przy `SMOKE_LIVE_MASS=1`** | `200`, treść z `live`, bez biletu w treści. Status 200 nie dowodzi, że API widzi Icecasta — hook łapie błędy połączenia i zwraca `live:false`; sprawdzany jest kształt odpowiedzi. `404` = brak trasy / zły deploy → FAIL |
| 11 | `POST /api/ordynariat/live-mass/icecast/source-auth` ze złym tokenem — **tylko przy `SMOKE_LIVE_MASS=1`** | `403` i **brak** nagłówka `icecast-auth-user: 1` |

Jeśli którykolwiek punkt zawiedzie - wdrożenie jest nieudane. Skrypt:
`bash infra/scripts/smoke.sh http://localhost:8080` (adres z `BASE_URL`).
Kroki 9–11 transmisji mszy wymagają jawnego `SMOKE_LIVE_MASS=1` (serwer
z Icecastem); bez flagi są wypisywane jako `SKIP` i nie liczą się jako FAIL,
żeby wdrożenie ani rollback na serwerze bez transmisji nie padało. Przy jawnej
fladze nie ma wyjątku na `404` endpointu statusu: brak trasy znaczy zły deploy
i kończy smoke test kodem FAIL.

Produkcja używa trybu **read-only**: `SMOKE_OTP` domyślnie `0`, więc żądanie
OTP jest pomijane i awaria SMTP nie cofa zdrowego wdrożenia. Staging ustawia
`SMOKE_OTP=1` automatycznie w `deploy.sh`/`rollback.sh` (jawna flaga, nie
zależność od `APP_ENV`). Ćwiczenie runtime (`verify-deploy-runtime.sh`) ustawia
`SMOKE_LIVE_MASS=1`, bo stos ćwiczenia ma Icecasta.

Na stagingu cały ruch poza `/healthz` jest chroniony Basic Auth (D-13), dlatego
smoke test potrzebuje danych logowania w zmiennej `SMOKE_AUTH` (format
`użytkownik:hasło`). `/healthz` jest wyłączony z Basic Auth, żeby healthcheck
Dockera, deploy i monitoring działały bez sekretów w adresie.

### 2.6 Środowiska

| Środowisko | Plik compose | Domena | Sekrety | Dane |
| --- | --- | --- | --- | --- |
| local | `docker-compose.yml` + `docker-compose.override.yml` | `http://localhost:8080` | `.env` (lokalny) | fikstury demo |
| staging | `docker-compose.yml` + `docker-compose.staging.yml` | `staging.<domena>`, Basic Auth | `STAGING_*` | wyłącznie fikstury `example.com` |
| production | `docker-compose.yml` | `<domena>`, HTTPS | `DEPLOY_*` | dane rzeczywiste uczestników |

Staging: osobny projekt compose (`ordynariat-staging`), osobne wolumeny,
`SEED_ON_START=true` i Basic Auth + `X-Robots-Tag: noindex`. `/healthz` jest
wyłączony z Basic Auth (healthcheck). Deploy na staging czyta `.env.staging`
(`DEPLOY_ENV=staging`) i domyślnie bierze dane z wolumenu `pb_data_staging`.
**Zakaz kopiowania bazy produkcyjnej na staging** — nawet zanonimizowanej (ADR-0019).

Testowe endpointy OTP (`/api/ordynariat/test/last-otp`) i `demo-login` działają **tylko
lokalnie**: wymagają jednocześnie `APP_ENV=development|local|test` **oraz**
`OTP_TEST_ENDPOINT_ENABLED=true` (demo dodatkowo `DEMO_LOGIN_ENABLED=true`).
Włączaj je wyłącznie w lokalnym `.env`; na stagingu i produkcji zostaw
wyłączone. Profil produkcyjny compose odrzuca start, gdy `APP_ENV` nie jest
`production`.

### 2.7 Rejestr wdrożeń i rollbacków

| Data | Wersja | Kto | Smoke | Rollback | Powód |
| --- | --- | --- | --- | --- | --- |
| 2026-10-26 | `v0.1.0-drill` → `v0.2.0-drill` | agent (ćwiczenie lokalne, NIE staging) | PASS 9/9 | nie | deploy na stosie staging-equivalent |
| 2026-10-26 | `v0.2.0-drill` → `v0.1.0-drill` | agent (ćwiczenie lokalne, NIE staging) | PASS 9/9 | tak (drill) | rollback przez `IMAGE_TAG` |

`deploy.sh` i `rollback.sh` wypisują linię `ROLLBACK|data|z_tag|na_tag|powód|wynik`,
którą człowiek wkleja do tabeli. `rollback.sh` zapisuje ją też do `ROLLBACK_LOG`
(domyślnie plik `rollback.log` obok skryptu, ignorowany przez git). Rollback
obrazu nie cofa migracji bazy — patrz § 6.

### 2.8 Ćwiczenie runtime wdrożenia i rollbacku (D-10/D-11)

Ćwiczenie odtwarza całą procedurę bez zewnętrznego serwera i bez sekretów:
buduje obrazy z bieżącego commita, publikuje je w lokalnym rejestrze
(`registry:2.8.3`), podnosi compose stagingowy z nakładką
`infra/docker/docker-compose.drill.yml`, robi backup (age), smoke, deploy nowego
tagu, rollback do poprzedniego i dwa testy negatywne.

```bash
bash infra/scripts/verify-deploy-runtime.sh
# Windows/WSL: uruchom w WSL (Docker Desktop); skrypt sam wybierze katalog roboczy
```

Wynik pierwszego przebiegu z 2026-10-26 (commit `0719d61`, WSL + Docker Desktop):

```text
DRILL RESULT: PASS
commit: 0719d61
stos początkowy: v0.1.0-drill (smoke 9/9)
deploy: v0.1.0-drill -> v0.2.0-drill (backup OK, smoke 9/9)
rollback: v0.2.0-drill -> v0.1.0-drill (smoke 9/9, wpis ROLLBACK|)
backup age: 1 archiwum(a)
test negatywny rollback: exit 2, wersja bez zmian
test negatywny deploy: exit 2, wersja bez zmian
sekrety w logach: brak
```

Log API po starcie i po deployu zawierał `[entrypoint] migracje zastosowane`,
a `check-migration-compat.mjs` zwrócił `OK: brak naruszeń kompatybilności
(10 plików migracji)`.

Po scaleniu mastera (`31a4bad`, 11 plików migracji) ćwiczenie powtórzono:
`DRILL RESULT: PASS`, deploy i rollback po smoke 9/9, backup age OK, testy
negatywne z kodami 2 i bez zmiany wersji.

Weryfikacja z 2026-11-01 (commit `3905722`, 12 plików migracji, WSL + Docker
Desktop) potwierdziła procedurę na aktualnym drzewie: `DRILL RESULT: PASS`,
kod wyjścia 0, deploy `v0.1.0-drill → v0.2.0-drill` i rollback po smoke 9/9,
wpis `ROLLBACK|2026-11-01|v0.2.0-drill|v0.1.0-drill|drill runtime|PASS`.
Przy okazji `verify-deploy-runtime.sh` sprawdza teraz tag obrazu we wszystkich
trzech kontenerach (`api`, `web`, `admin`), a nie tylko w API.

To samo ćwiczenie uruchamia workflow `.github/workflows/deploy-drill.yml`
(`workflow_dispatch`, runner Ubuntu, bez sekretów). Po wypchnięciu gałęzi link
do przebiegu znajdziesz w Actions → „Deploy drill (runtime, bez sekretów)”.
Workflow jest źródłem linku do runa wymaganego w issue #169.

Ćwiczenie **nie zastępuje** wdrożenia na serwer staging: nie testuje SSH,
sekretów `STAGING_*`, logowania do `ghcr.io` ani prawdziwej domeny. Taki przebieg
pozostaje do wykonania, gdy środowisko staging i sekrety będą skonfigurowane;
jego wynik dopisz do tabeli w § 2.7.

Przy okazji ćwiczenie wykryło i domknęło błędy runtime: Basic Auth obejmował
`/healthz` (staging był `unhealthy`), powtórzony smoke test dostawał `429` przez
stały adres OTP, a `rollback.sh` wymagał Node i manifestu w rejestrze nawet gdy
obraz był lokalnie. Wszystkie trzy są poprawione i pokryte testami.

### 2.9 Wydanie obrazów i APK

- `release.yml` (tag `v*`) buduje trzy obrazy lokalnie, skanuje Trivy w wersji
  `0.36.0` (ten sam SHA co `security.yml`) i dopiero po skanie robi `docker push`.
  Tag `vX.Y.Z` jest niezmienny — ponowne wydanie jest odrzucane.
- Wszystkie akcje w workflow są pinowane do SHA commitów; aktualizuje je
  Dependabot (`github-actions`).
- `android-release` w tym samym workflow buduje podpisany APK profilem release
  (A-08/A-09). Wymaga sekretów `ANDROID_KEYSTORE_BASE64`,
  `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` i
  zmiennej `VITE_PB_URL` (HTTPS). Bez keystore'a job kończy się warningiem i
  pomija APK — obrazy nadal się wydają. Szczegóły: `src-cordova/README.md`.
- Testy DR (backup, restore-test, healthcheck) uruchamia job `integration`
  w `ci.yml`; nie wymagają PocketBase ani sekretów.

### 2.10 Wymagania jednorazowe przed pierwszym wdrożeniem

| Co | Gdzie | Skutek braku |
| --- | --- | --- |
| Klucz publiczny age (`age1...`) | `infra/age/recipient.txt` (nie sekret) | backup i deploy kończą się błędem (S-08) |
| Klucz prywatny age | menedżer haseł + nośnik offline, **poza serwerem** | brak możliwości odtworzenia kopii |
| `PB_WORKER_EMAIL` / `PB_WORKER_PASSWORD` | `.env` na serwerze | push wyłączony; API nie zakłada konta `push_worker` |
| `PB_MEDIA_WORKER_EMAIL` / `PB_MEDIA_WORKER_PASSWORD` | `.env` na serwerze | konwersja nagrań wyłączona; nagrania zostają w `pending`; API nie zakłada konta `media_worker` |
| `BACKUP_OFFSITE_CMD` | `.env` + skrypt wysyłki (opcjonalnie) | brak kopii poza hostem (§ 3.6) |
| `docker login ghcr.io` | konto serwera z `packages:read` | `compose pull` nie pobierze obrazów |

Po skonfigurowaniu `PB_WORKER_*` restart API zakłada lub aktualizuje konto
w kolekcji `push_worker`; worker **nie** loguje się już jako superuser (S-09).

### 2.11 Transmisja mszy (Icecast, ADR-0105)

Organizator nadaje tłumaczenie mszy z aplikacji nadawcy → Icecast → odtwarzacz
`/msza` w aplikacji pielgrzyma. Icecast nie publikuje portu na hoście: jedyną
publiczną ścieżką jest `/live/msza.mp3` przez Caddy, a każdy słuchacz musi mieć
krótkotrwały bilet z API.

**Zmienne w `.env` serwera** (bez nich usługa `icecast` nie startuje albo API
zwraca `503` przy wydawaniu tokenu):

| Zmienna | Znaczenie |
| --- | --- |
| `LIVE_MASS_SECRET` | sekret HMAC tokenów nadawcy i biletów słuchaczy, min. 32 znaki |
| `ICECAST_SOURCE_PASSWORD` | hasło źródła Icecasta (nadawca) |
| `ICECAST_RELAY_PASSWORD` | hasło przekazywania (relew) |
| `ICECAST_ADMIN_PASSWORD` | hasło panelu administracyjnego Icecasta |
| `INGEST_ADDRESS` | host ingest źródła, np. `ingest.<domena>` (DNS-only, bez proxy Cloudflare) — ADR-0115 |

Sekrety ustawia się wyłącznie w `.env` na serwerze; w repo i w `.env.example`
są tylko puste klucze. `LIVE_MASS_SECRET` wygeneruj raz i zachowaj:
`openssl rand -hex 32` (64 znaki heksu, minimum to 32 znaki); hasła `ICECAST_*`
to niezależne losowe wartości. Rotacja `LIVE_MASS_SECRET` unieważnia wszystkie
bilety i tokeny nadawcy — trzeba jej dokonać poza transmisją.

**Usługa i konfiguracja:** `icecast` to usługa z `infra/docker/docker-compose.yml`
(obraz `libretime/icecast`, konfiguracja `infra/icecast/icecast.xml` kopiowana
do kontenera przy starcie), w tej samej sieci Dockera co `api` i `caddy`.
Bez haseł `ICECAST_*` kontener nie startuje (entrypoint kończy się błędem),
a bez `LIVE_MASS_SECRET` API zwraca `503` przy wydawaniu tokenu i biletu.

**Ingest źródła (ADR-0115):** nadawca łączy się po HTTPS z `INGEST_ADDRESS`
(rekord DNS **bez proxy Cloudflare**, „szara chmurka”), a Caddy kończy TLS
i przekazuje tylko `PUT /live/msza.mp3` do `icecast:8000` z `flush_interval -1`.
Dzięki temu strumień nie przechodzi przez Cloudflare (brak limitu 100 MB treści
żądania i buforowania). Witryna ingestu nie ma kompresji, stron statusu ani logu
dostępu (nagłówek `Authorization` z tokenem nadawcy nie trafia do dziennika).
Pusty `INGEST_ADDRESS` daje `ingest.localhost` z certyfikatem wewnętrznym Caddy
(tylko dev). W aplikacji nadawcy adres wpisuje się w polu „Adres serwera
nadawczego”; token nadawcy zostaje w magazynie sekretów systemu.

**Porty:** Icecast słucha w sieci Dockera na `icecast:8000` (panel administracyjny
też na 8000, ale nie jest wystawiony). Publicznie nic nie jest wystawione poza
Caddy (80/443); Caddy proxuje `/live/msza.mp3` dla słuchaczy z `flush_interval -1`
(bez buforowania) i przyjmuje źródło na `INGEST_ADDRESS`. Strony statusu
i panel Icecasta są niedostępne (`/live/*` poza strumieniem → `404`). Stos E2E
(`docker-compose.e2e.yml`) publikuje Icecast na `127.0.0.1:18000`, żeby test
mógł wysłać źródło — to port wyłącznie testowy.

**Weryfikacja ręczna:** `curl -sI https://<domena>/live/msza.mp3` bez biletu
musi zwrócić `401` albo `403` (Icecast żyje i odrzuca). `502`, `504` albo
timeout oznacza, że usługa `icecast` nie działa albo Caddy nie proxuje ścieżki.

**Token nadawcy w panelu:** organizator z rolą admin/superadmin otwiera
`/admin/funkcje/msza`, sekcję „Token nadawcy”, klika „Wygeneruj token” i wkleja
go do aplikacji nadawcy. Token jest krótkotrwały (godzina ważności jest pokazana
w panelu), nie zapisuj go w plikach ani nie wysyłaj dalej.

**Restart Icecasta** (po zmianie haseł albo zawieszeniu transmisji):

```bash
# produkcja (jak w deploy.sh: --env-file i ten sam zestaw -f)
docker compose --env-file .env -f infra/docker/docker-compose.yml restart icecast
docker compose --env-file .env -f infra/docker/docker-compose.yml logs --tail=50 icecast
# staging: --env-file .env.staging i dodatkowo -f infra/docker/docker-compose.staging.yml
```

Restart przerywa trwającą transmisję: nadawca musi połączyć się ponownie,
a słuchacze dostaną „Słaby zasięg — łączę ponownie…” i wznowią odtwarzanie
sami (do 5 prób co 3 s). Nie restartuj Icecasta w trakcie mszy.

**Lista kontrolna przed mszą** (5 minut wcześniej):

1. `SMOKE_LIVE_MASS=1 bash infra/scripts/smoke.sh https://<domena>` — zielony,
   w tym kroki 9–11 wymagane jako trzy linie `PASS` (Icecast żyje, strumień bez
   biletu odrzucony, `source-auth` odrzuca zły token); jakikolwiek `SKIP` albo
   `FAIL` w tych krokach blokuje transmisję.
2. Token nadawcy z panelu (`/admin/funkcje/msza` → „Token nadawcy”) jest
   wklejony do aplikacji nadawcy; aplikacja nadawcy łączy się z Icecastem
   i widać „Na żywo” na `/msza` w aplikacji pielgrzyma.
3. Testowe odsłuchanie na telefonie z sieci komórkowej (nie tylko Wi-Fi):
   dźwięk gra, po zgaszeniu ekranu nie przerywa.
4. `docker compose --env-file .env -f infra/docker/docker-compose.yml logs --tail=20 icecast` — bez błędów `stream_auth`/`listener_add`.
5. Zapasowe łącze albo hot-spot: transmisja idzie z jednego miejsca, awaria
   tamtejszego internetu zatrzymuje dźwięk dla wszystkich.

## 3. Backup

> Zweryfikowano: 2026-10-25 · 38552d8 · utrzymujący system

### 3.1 Co jest w wolumenie `pb_data`

| Zawartość | Dlaczego krytyczne |
| --- | --- |
| `data.db` | cała baza: użytkownicy, pielgrzymki, uczestnicy, treści |
| `data.db-wal`, `data.db-shm` | dziennik WAL — `sqlite3 .backup` obejmuje go spójnie |
| `types.d.ts` | wygenerowane typy (odtwarzalne) |
| `storage/` | przesłane pliki (zdjęcia, załączniki) — kopiowane osobno przez `rsync` |
| klucz podpisu tokenów i ustawienia | **ich utrata wylogowuje wszystkich** — dlatego kopiujemy całe `pb_data` poza `data.db` |

### 3.2 Harmonogram

| Typ | Częstotliwość | Retencja | Miejsce |
| --- | --- | --- | --- |
| Codzienny | 02:00 UTC | 14 dni | serwer (dysk) |
| Tygodniowy | poniedziałek 02:00 UTC | 14 dni | serwer + magazyn zewnętrzny (UE) |
| Miesięczny | 1. dzień miesiąca 02:00 UTC | 14 dni | magazyn zewnętrzny (UE) |
| Przed wdrożeniem | przy każdym deploy | 5 ostatnich | serwer |

Rodzaj kopii wynika z daty: 1. dzień miesiąca → `monthly`, poniedziałek → `weekly`,
pozostałe dni → `daily`. Rodzaj nie wydłuża retencji: każda kopia żyje 14 dni
(`BACKUP_KEEP_DAYS`), więc kopia z danymi pielgrzymki wygasa najpóźniej 14 dni
po czystce w bazie ([ADR-0085](../adr/0085-brak-samoobslugowej-edycji-i-usuwania-konta.md)).
Kopie w magazynie zewnętrznym podlegają tej samej granicy 14 dni. Wszystkie kopie opuszczające serwer są **szyfrowane**
kluczem publicznym `age` ([`infra/age/README.md`](../../infra/age/README.md)).

> **Uwaga zweryfikowana na kodzie PocketBase 0.40.5: podkomenda `pocketbase backup`
> NIE ISTNIEJE.** Dostępne komendy to tylko `serve` i `superuser`
> (patrz [ADR-0011](../adr/0011-pocketbase-0-40-ustalenia.md)). W trybie `auto`
> `backup.sh` wykonuje **oba warianty**: snapshot `sqlite3 data.db ".backup ..."`
> oraz **Backups API** (`POST /api/backups`, spójny ZIP). Gdy API nie odpowiada,
> snapshot sqlite pozostaje ważną kopią, a ostrzeżenie trafia do logu.
> Katalog `storage/` i reszta `pb_data` są kopiowane niezależnie od trybu.

### 3.3 Backup ręczny

```bash
export PB_DATA_DIR=/var/lib/docker/volumes/pb_data/_data
export BACKUP_DEST=/var/backups/ordynariat
# Port 8090 nie jest opublikowany na hoście - API pytaj pod adresem kontenera.
# Gdy API nie działa, pomiń PB_URL: tryb auto i tak zrobi snapshot sqlite.
API_IP="$(docker compose --env-file .env -f infra/docker/docker-compose.yml exec -T api hostname -i)"
export PB_URL="http://${API_IP}:8090"
# dane superusera są w .env serwera (nie zapisuj ich w repo/historii)
export PB_ADMIN_EMAIL=...
export PB_ADMIN_PASSWORD=...

./infra/scripts/backup.sh --label "przed-migracja-2026-11"
ls -lh "$BACKUP_DEST" | tail -5
```

Sukces: na liście jest świeży plik `.tar.gz.age` z dzisiejszą datą i rozmiarem
zbliżonym do poprzednich (nie zero, nie kilka KB). Niepowodzenie: brak pliku
albo rozmiar o rząd wielkości mniejszy — patrz § 12.5.

Kody wyjścia: `0` sukces, `1` błąd kopiowania (w tym brak miejsca), `2` błąd
weryfikacji (integralność/suma), `3` blokada zajęta (inny backup w toku —
nie jest błędem krytycznym).

Bez poprawnego klucza `age1...` skrypt zostawia jawny katalog i loguje ostrzeżenie.
Na produkcji ustaw `BACKUP_REQUIRE_ENCRYPTION=1` — wtedy brak klucza kończy backup
kodem `1`, zamiast zostawiać nieszyfrowane dane.

### 3.4 Zawartość jednej kopii

```
<BACKUP_DEST>/<RRRR-MM-DD_HHMM>/
  data.db            # spójny snapshot SQLite
  storage/           # pliki organizatora (rsync --delete w obrębie kopii)
  pb_data-extra/     # klucz podpisu, ustawienia, logi — bez data.db
  api-backup.zip     # tryb api/auto: oryginalny ZIP z Backups API
  manifest.json      # tryb, rodzaj, wersja aplikacji i migracji, SHA256
<BACKUP_DEST>/backup-<RRRR-MM-DD_HHMM>-<rodzaj>[-etykieta].tar.gz.age
<BACKUP_DEST>/last-backup.json
```

Po zaszyfrowaniu jawny katalog jest usuwany (`shred`, jeśli dostępny).
`last-backup.json` zawiera `finishedAt`, `sizeBytes`, `mode`, `integrityOk`,
`kind` i `archive` — z niego korzysta monitoring (§ 5).

### 3.5 Retencja

```bash
# Plan bez usuwania — uruchamiaj przed każdym przebiegiem produkcyjnym
./infra/scripts/retention.sh --dry-run

# Właściwa rotacja: zostają kopie z ostatnich 14 dni (BACKUP_KEEP_DAYS)
./infra/scripts/retention.sh
```

Czystka danych w bazie działa osobno: cron API `retention-daily` (03:00 UTC)
usuwa dane pielgrzymki `end_date + 14 dni` (uczestnicy z PESEL i zdrowiem,
konta pielgrzymów, czat z załącznikami, subskrypcje push) oraz logi dostępu
i kolejkę e-maili starsze niż 14 dni. Bez karencji i bez raportu; usuwa tylko
przy `RETENTION_EXECUTE=true`. Organizator przesuwa czystkę jednej pielgrzymki
polem `retention_months` (miesiące, 0–12). Podgląd zakresu:
`POST /api/ordynariat/retention/run` (superadministrator).

Pliki spoza wzorca `backup-*.tar.gz.age` nigdy nie są usuwane. `--dry-run`
nie zmienia niczego; wynik trafia do `<BACKUP_DEST>/retention.log`.

## 4. Odtworzenie z backupu (procedura ćwiczona kwartalnie)

> Zweryfikowano: 2026-10-26 · d0df759 · utrzymujący system

> **Ta procedura jest testowana raz na kwartał** (`restore-test.sh`, § 4.5).
> Nietestowany backup nie jest backupem. Wynik testu zapisujemy w § 4.4.

### 4.1 Odtworzenie na staging

Staging ma osobny projekt compose i osobny wolumen `pb_data_staging`
(`infra/docker/docker-compose.staging.yml`), więc odtwarzamy do wolumenu, nie do
katalogu na hoście.

```bash
DC="docker compose --env-file .env.staging -f infra/docker/docker-compose.yml -f infra/docker/docker-compose.staging.yml"

# 1. Zatrzymaj stack stagingowy (wolumen pb_data_staging zostaje)
$DC down

# 2. Odszyfruj i rozpakuj backup do wolumenu stagingowego
AGE_IDENTITY_FILE=~/.age/ordynariat.txt \
  ./infra/scripts/restore.sh /var/backups/ordynariat/backup-2026-11-01_0200-daily.tar.gz.age \
  --volume pb_data_staging --force

# 3. Podnieś stack
$DC up -d

# 4. Zweryfikuj
bash infra/scripts/smoke.sh https://staging.<domena>
```

`restore.sh` odmawia użycia jako celu katalogu `/`, katalogu domowego i katalogu
repozytorium — `--force` kasuje zawartość celu. Klucz prywatny podaj przez `--key`
albo `AGE_IDENTITY_FILE`; nigdy nie umieszczaj go w repozytorium. Katalog jako cel
(`--dest`) jest tylko do prób lokalnych.

### 4.2 Weryfikacja po odtworzeniu (obowiązkowa)

| # | Co sprawdzić | Jak |
| --- | --- | --- |
| 1 | Liczba użytkowników | `SELECT COUNT(*) FROM users` w stosunku do stanu sprzed |
| 2 | Liczba pielgrzymek i uczestników | porównanie z manifestem/rejestrem |
| 3 | Logowanie OTP działa | wyślij kod na testowy adres |
| 4 | Pliki z `storage/` są dostępne | otwórz losowe zdjęcie z galerii pielgrzymki |
| 5 | Reguły dostępu działają | test: użytkownik A nie widzi uczestnika B |

### 4.3 Odtworzenie na produkcji (sytuacja awaryjna)

Produkcja trzyma dane w wolumenie Dockera `pb_data`, więc odtwarzamy do wolumenu.
**Ta procedura nadpisuje wszystko, co zapisano po dacie backupu** (uczestników,
zgody, czat, ustawienia).

**Wszystkie bloki tej sekcji wykonuj jako root.** Zaloguj się raz: `sudo -i`.
Potem wykonuj bloki po kolei. Następny blok uruchamiaj **dopiero**, gdy poprzedni
zakończył się sukcesem.

Po utracie połączenia SSH powtórz `sudo -i`, potem `cd /srv/ordynariat` i linię
zaczynającą się od `DC=`, zanim przejdziesz dalej.

Potrzebne są **dwa klucze**:

- **prywatny klucz `age`** z menedżera haseł. Nie ma go na serwerze (§ 2.10):
  skopiuj go na serwer tylko na czas odtworzenia i usuń po zakończeniu.
  Pod `sudo` katalog `~` to `/root`.
- **`PB_ENCRYPTION_KEY` z dnia backupu** (wartość z menedżera haseł, nie
  bieżąca). Jeśli klucz był później rotowany, wpisz starą wartość do `.env`
  przed startem API. Z innym kluczem API kończy się kodem 1
  ([sekrety.md § 4.2](sekrety.md#42-pbencryptionkey)).

**Zanim zmienisz `.env`, zapisz obecny `PB_ENCRYPTION_KEY`** w menedżerze haseł.
Bez niego nie wrócisz do stanu sprzed odtworzenia (część C powrotu).

**Krok 1 — zatrzymaj stack** (wolumen `pb_data` zostaje):

```bash
cd /srv/ordynariat   # katalog repozytorium na serwerze
DC="docker compose --env-file .env -f infra/docker/docker-compose.yml"
$DC down
```

Sukces: polecenie kończy się kodem 0, a `$DC ps` nic nie pokazuje.

**Krok 2 — skopiuj cały wolumen do kopii z datą i godziną** (droga powrotu):

`backup.sh` nie wystarczy: przy uszkodzonej bazie zatrzymuje się na weryfikacji
i nie zapisze nowej kopii. Kopia wolumenu zapisuje go dokładnie tak, jak jest.

Najpierw sprawdź miejsce. Kopia zajmie tyle, ile obecny wolumen `pb_data`. Odtworzenie
rozpakowuje backup w katalogu tymczasowym `restore.sh` (zwykle `/tmp`), więc potrzeba też
miejsca na rozpakowany backup: `docker system df -v`, `df -h /var/lib/docker/volumes /tmp`.

```bash
KOPIA="pb_data_przed_$(date +%Y%m%d_%H%M)"
echo "$KOPIA"
if ! RUNNING=$(docker ps -q --filter volume=pb_data); then
  echo "BŁĄD: docker ps nie działa, nic nie skopiowano"
elif [ -n "$RUNNING" ]; then
  echo "BŁĄD: kontener nadal używa pb_data, najpierw zatrzymaj stack"
else
  docker volume create "$KOPIA" && docker run --rm \
    -v pb_data:/from:ro \
    -v "$KOPIA":/to \
    alpine:3.21 sh -c '
      [ -z "$(ls -A /to)" ] || { echo "BŁĄD: cel kopii nie jest pusty, nic nie skopiowano"; exit 1; }
      cp -a /from/. /to/ || { echo "BŁĄD: kopiowanie nie powiodło się"; exit 1; }
      [ "$(find /from -type f | wc -l)" = "$(find /to -type f | wc -l)" ] || { echo "BŁĄD: liczba plików kopii się nie zgadza"; exit 1; }
      [ "$(find /from -type f -exec cat {} + | wc -c)" = "$(find /to -type f -exec cat {} + | wc -c)" ] || { echo "BŁĄD: rozmiar kopii się nie zgadza"; exit 1; }
      [ -s /from/data.db ] || echo "UWAGA: brak data.db, do tej kopii nie wrócisz blokiem B"
      echo "KOPIA OK"'
fi
```

**Zapisz tę nazwę** (menedżer haseł albo kartka). Bez niej nie wrócisz do tej kopii.

Sukces: ostatnia linia wyniku to `KOPIA OK`. Bez tej linii kopia jest nieudana:
**nie przechodź dalej**, nie rób kroku 3. Istniejącej kopii nic nie nadpisze, bo niepusty cel jest odrzucany.

Jedyny wyjątek: gdy przed `KOPIA OK` pojawi się wiersz `UWAGA: brak data.db, do tej kopii nie wrócisz blokiem B`,
wolumen nie ma bazy (na przykład był pusty). Taka kopia nie nadaje się do powrotu blokiem B,
ale brak bazy to właśnie powód odtworzenia: **krok 3 jest dozwolony**.

Jeśli blok wypisze `BŁĄD: kontener nadal używa pb_data`, wróć do kroku 1 i zatrzymaj stack.
Jeśli wypisze `BŁĄD: docker ps nie działa`, sprawdź, czy Docker działa. W obu przypadkach
nic nie zostało skopiowane: uruchom blok od nowa.

**Krok 3 — odtwórz backup do wolumenu `pb_data`**:

```bash
AGE_KEY=/root/.age/ordynariat.txt   # skopiowany klucz; pod sudo ~ to /root
./infra/scripts/restore.sh /var/backups/ordynariat/<plik.tar.gz.age> \
  --volume pb_data --force --key "$AGE_KEY"
```

Sukces: linia `restore OK volume=pb_data integrity=ok counts=[...]`.
Dopiero gdy ją zobaczysz, uruchom krok 4.

Błąd: nie uruchamiaj API. **Nie uruchamiaj ponownie kroku 2** z tą samą nazwą kopii:
kopia już istnieje, a kopiowanie zmienionego `pb_data` nie da kopii sprzed odtworzenia.
Napraw przyczynę i **powtórz tylko krok 3**. Chcesz wrócić do stanu sprzed odtworzenia? Użyj powrotu poniżej.

**Krok 4 — podnieś stack**:

Jeśli `PB_ENCRYPTION_KEY` w `.env` nie jest kluczem z dnia backupu, wpisz do `.env`
klucz z dnia backupu (obecny masz już zapisany, patrz wyżej). Dopiero potem:

```bash
# models to usługa jednorazowa: --wait dla całego stacku zgłosiłby fałszywy błąd
$DC up -d --wait api web admin caddy
# reszta usług (models, icecast, push-worker, media-worker) bez --wait
$DC up -d
bash infra/scripts/smoke.sh https://<domena>
```

Sukces: `$DC ps` pokazuje `api`, `web`, `admin` i `caddy` jako `healthy`, smoke
test przechodzi, a dane widzisz w panelu organizatora (§ 4.2).

**Krok 4 się nie udał:** sprawdź logi API: `$DC logs --tail=100 api`.
Linia `cipher: message authentication failed` znaczy, że `PB_ENCRYPTION_KEY` w `.env`
jest zły (inny niż klucz, którym zaszyfrowano bazę). Wpisz do `.env` klucz z dnia backupu
z menedżera haseł i uruchom ponownie **cały blok kroku 4** (od pierwszego `up` do smoke testu). Nie uruchamiaj kroku 2 ponownie.

Na koniec usuń klucz z serwera:

```bash
shred -u /root/.age/ordynariat.txt
```

**Gdy krok się nie uda:**

- **Przed dotknięciem wolumenu** (brak klucza, brak `age`/`sqlite3`, uszkodzone
  archiwum, nieudany `integrity_check`): dane produkcji są nietknięte. Wpisz do `.env`
  obecny `PB_ENCRYPTION_KEY` (zapisany przed zmianą), potem uruchom stary stack:
  `$DC up -d --wait api web admin caddy`, a następnie `$DC up -d`.
- **Podczas kopiowania do wolumenu** (`kopiowanie do wolumenu ... nie powiodło
  się`): **nie uruchamiaj API**. Powtórz tylko krok 3 z dobrym plikiem albo wróć do kopii (poniżej).

**Powrót do kopii z kroku 2** — użyj, gdy odtworzenie się nie udało albo dane są gorsze
niż przed nim. W miejsce `<nazwa-kopii>` wpisz nazwę zapisaną w kroku 2.

**A. Zatrzymaj stack.** Po nowym logowaniu najpierw `sudo -i`, potem blok poniżej
(ustawia katalog repozytorium i `DC`, bo to może być nowa sesja):

```bash
cd /srv/ordynariat   # katalog repozytorium; bez niego --env-file .env nie zadziała
DC="docker compose --env-file .env -f infra/docker/docker-compose.yml"
$DC down
```

Sukces: `$DC down` kończy się kodem 0, a `$DC ps` nic nie pokazuje. Bez tego nie uruchamiaj bloku B.

**B. Przywróć dane z kopii.** W pierwszym wierszu wpisz nazwę kopii w miejsce `<nazwa-kopii>`.
Blok najpierw sprawdza, czy stack nie używa `pb_data`, i czy kopia istnieje oraz ma bazę.
Dopiero potem czyści `pb_data`. Błędna nazwa kończy się przed czyszczeniem.

```bash
KOPIA="<nazwa-kopii>"
if ! RUNNING=$(docker ps -q --filter volume=pb_data); then
  echo "BŁĄD: docker ps nie działa, pb_data nietknięte"
elif [ -n "$RUNNING" ]; then
  echo "BŁĄD: kontener nadal używa pb_data, najpierw zatrzymaj stack"
elif docker volume inspect "$KOPIA" > /dev/null; then
  docker run --rm \
    -v "$KOPIA":/from:ro \
    -v pb_data:/to \
    alpine:3.21 sh -c '
      test -s /from/data.db || { echo "BŁĄD: brak /from/data.db w kopii, pb_data nietknięte"; exit 1; }
      find /to -mindepth 1 -delete || { echo "BŁĄD: nie udało się opróżnić pb_data"; exit 1; }
      cp -a /from/. /to/ || { echo "BŁĄD: kopiowanie z kopii nie powiodło się"; exit 1; }
      [ "$(find /from -type f | wc -l)" = "$(find /to -type f | wc -l)" ] || { echo "BŁĄD: liczba plików się nie zgadza"; exit 1; }
      [ "$(find /from -type f -exec cat {} + | wc -c)" = "$(find /to -type f -exec cat {} + | wc -c)" ] || { echo "BŁĄD: rozmiar danych się nie zgadza"; exit 1; }
      echo "POWRÓT OK"'
else
  echo "BŁĄD: nie ma kopii o nazwie $KOPIA, pb_data nietknięte"
fi
```

Błąd w bloku B (brak `POWRÓT OK`): nie uruchamiaj API i **nie uruchamiaj ponownie kroku 2**.
Kopia jest tylko do odczytu, więc powtórzenie bloku B z tą samą nazwą jej nie narusza.

**C. Przywróć obecny klucz i podnieś stack** — dopiero po `POWRÓT OK`. Wpisz do `.env`
obecny `PB_ENCRYPTION_KEY` (ten zapisany przed zmianą), a potem:

```bash
$DC up -d --wait api web admin caddy
$DC up -d
```

Wolumen kopii usuń **dopiero po** sprawdzeniu odtworzonych danych (§ 4.2):
`docker volume rm "<nazwa-kopii>"`.

### 4.4 Rejestr testów odtworzenia

`restore-test.sh` dopisuje wiersz automatycznie (data, czas odtworzenia, liczby
rekordów, wynik). Wiersz ręczny uzupełnij o osobę wykonującą.

| Data | Wykonujący | Backup | Data backupu | Czas | Wynik |
| --- | --- | --- | --- | --- | --- |
| — | — | — | — | — | pierwszy wpis po wdrożeniu środowiska stagingowego |

### 4.5 Kwartalny test odtworzenia

```bash
# Najnowszy backup z BACKUP_DEST, środowisko tymczasowe, sprzątanie po teście
AGE_IDENTITY_FILE=~/.age/ordynariat.txt ./infra/scripts/restore-test.sh

# Konkretny plik, bez wpisu do rejestru (np. w PR)
./infra/scripts/restore-test.sh --backup <plik.tar.gz.age> --no-record
```

Kody: `0` sukces, `1` niepowodzenie odtworzenia lub smoke testu, `2` brak klucza
prywatnego. Test nigdy nie dotyka produkcji — używa katalogu tymczasowego i
opcjonalnego `SMOKE_URL` wskazującego staging.

## 5. Monitoring

> Zweryfikowano: 2026-10-26 · d0df759 · utrzymujący system

### 5.1 Alerty, odbiorcy i progi

**Alert bez odbiorcy jest bezużyteczny** — każdy wiersz poniżej ma przypisaną rolę,
kanał i czas reakcji. Lista kontaktów (numery, adresy) jest poza repozytorium,
w miejscu wskazanym w § 12.

| Alert | Próg | Narzędzie | Odbiorca (rola i kanał) | Czas reakcji | Procedura |
| --- | --- | --- | --- | --- | --- |
| Dostępność `/healthz` | każdy nieudany przebieg (cron co 5 min) | `healthcheck.sh` | utrzymujący system, telefon i e-mail z listy kontaktów | 15 min w dzień, 1 h w nocy | § 5.2 A, potem § 12.1 |
| Miejsce na dysku | < 15% ostrzeżenie, < 5% krytyczny | `healthcheck.sh` | utrzymujący system, e-mail z listy kontaktów | tego samego dnia | § 5.2 B, potem § 12.2 |
| Wiek ostatniego backupu | > 26 h albo brak `last-backup.json` | `healthcheck.sh` | utrzymujący system, e-mail z listy kontaktów | tego samego dnia | § 5.2 C, potem § 12.5 |
| Błędy 5xx w API | > 1% żądań w logu | `/var/log/caddy/access.log` (JSON) | utrzymujący system, telefon z listy kontaktów | 30 min | § 5.2 D, potem § 12.1 |
| Nieudane wysyłki e-mail | > 5 w 15 min | tabela `email_messages` i cron | utrzymujący system, e-mail z listy kontaktów | tego samego dnia | § 7 i panel dostawcy poczty |
| Liczba żądań OTP na IP | > 100/h | logi limitera i Caddy | utrzymujący system, e-mail z listy kontaktów | tego samego dnia | § 7 (429) i ADR-0011 |
| Nieudane weryfikacje OTP | > 20/h | tabela `security_events` i logi | utrzymujący system, e-mail z listy kontaktów | tego samego dnia | § 7 (OTP) i przegląd `security_events` |
| Nowa podatność krytyczna | CVSS ≥ 9,0 lub `critical` | `security.yml` i Dependabot | administrator systemu, e-mail z listy kontaktów | 7 dni | rejestr wyjątków R-12 i `security.md` |
| Nieudana czystka retencyjna | brak linii `retention:` w logu API po 03:00 UTC albo wpis `zadanie nieudane` | logi kontenera `api` | administrator danych, e-mail z listy kontaktów | tego samego dnia | § 3.5 (podgląd `retention/run`) |
| Rozmiar `data.db` | wzrost > 50% w tydzień bez wyjaśnienia | cron | utrzymujący system, e-mail z listy kontaktów | w tym samym tygodniu | § 7 i uzgodnienie z organizatorem |

Progi techniczne `healthcheck.sh` są w jednym pliku:
[`infra/monitoring/thresholds.json`](../../infra/monitoring/thresholds.json).
Zmiana progu jest widoczna w diffie i nie wymaga zmiany skryptu.

```bash
# Cron co 5 minut; kod 0/1/2 = ok/ostrzeżenie/krytyczny.
# HEALTHCHECK_BASE_URL musi wskazywać domenę: domyślny http://127.0.0.1:8090
# na produkcji zawsze da stan krytyczny (port 8090 nie jest wystawiony na hoście).
BACKUP_DEST=/var/backups/ordynariat \
HEALTHCHECK_BASE_URL=https://<domena> \
ALERT_EMAIL=utrzymanie@example.org \
  ./infra/scripts/healthcheck.sh
```

**Kanał techniczny:** `ALERT_EMAIL` na serwerze (poza repozytorium, AGENTS.md §5),
opcjonalnie `ALERT_WEBHOOK`. Dostawca zewnętrznego monitoringu wymaga nowego ADR-a
(zakres danych, lokalizacja, koszt); do tego czasu monitoring działa lokalnie.
Alert nie zawiera danych osobowych ani kodów OTP (ADR-0010 pkt 9).

### 5.2 Runbook: reakcja na alert

Najpierw ustaw `DC` (skopiuj tę linię raz na sesję; polecenia uruchamiaj z katalogu repozytorium):

```bash
DC="docker compose --env-file .env -f infra/docker/docker-compose.yml"
```

#### A. `brak odpowiedzi /healthz` (krytyczny)

1. Sprawdź kontenery: `$DC ps` — czy `caddy` i `api` są `healthy`.
2. Sprawdź wejście: `curl -i https://<domena>/healthz` oraz API od środka kontenera:
   `$DC exec -T api wget -qO- http://127.0.0.1:8090/api/health`.
3. Logi: `$DC logs --tail=200 caddy api`.
4. Napraw: `$DC up -d --force-recreate <usługa>`; jeśli API nie wstaje —
   sprawdź migracje i miejsce na dysku (§ 5.2 B).
5. Eskaluj: brak przywrócenia w 15 minut albo awaria w trakcie pielgrzymki →
   utrzymujący + organizator natychmiast.

#### B. `wolne miejsce` (ostrzeżenie < 15%, krytyczny < 5%)

1. `df -h`, `docker system df`, `du -sh "$BACKUP_DEST"`.
2. Plan retencji: `./infra/scripts/retention.sh --dry-run`, potem bez `--dry-run`.
3. Wyczyść stare obrazy/logi: `docker image prune -f`, rotacja logów Dockera.
4. **Nie usuwaj** najnowszej kopii ani `last-backup.json`.
5. Eskaluj: poniżej 5% natychmiast; poniżej 2% — wstrzymaj wdrożenia.

#### C. `brak backupu / backup starszy niż 26 h` (krytyczny)

1. `cat "$BACKUP_DEST/last-backup.json"` i `tail -50 /var/log/ordynariat/backup.log`.
2. Sprawdź blokadę: `fuser "$BACKUP_DEST/.backup.lock"` — jeśli trwa inny przebieg,
   poczekaj; kod `3` nie jest błędem.
3. Sprawdź miejsce (alert B) i dostęp do API:
   `docker compose --env-file .env -f infra/docker/docker-compose.yml exec -T api wget -qO- http://127.0.0.1:8090/api/health`.
4. Uruchom ręcznie: `./infra/scripts/backup.sh --mode auto`.
   Gdy API nie odpowiada: `--mode sqlite` (albo kontener
   `infra/docker/docker-compose.backup.yml`). Bez klucza `age` backup **nie może**
   opuścić serwera — uzupełnij `infra/age/recipient.txt` i powtórz.
5. Sprawdź wynik: `manifest.json`, `PRAGMA integrity_check`, `last-backup.json`.
6. Eskaluj: brak jakiegokolwiek backupu > 48 h → utrzymujący; utrata klucza
   prywatnego `age` → natychmiast, bo wszystkie kopie są nieczytelne.

#### D. `błędy 5xx > 1%` (ostrzeżenie)

1. `grep '"status":5' /var/log/caddy/access.log | tail -50`.
2. `$DC logs --tail=200 api` — błędy bazy, brak miejsca, limity.
3. Sprawdź ostatnie wdrożenie: jeśli 5xx zaczęły się po deployu, wykonaj rollback
   (§ 2.3).
4. Eskaluj: > 5% albo błędy dotyczą zapisu uczestnika → natychmiast.

### 5.3 Przegląd wydań PocketBase

Workflow `.github/workflows/pocketbase-watch.yml` porównuje `PB_VERSION`
z najnowszym wydaniem raz w tygodniu i publikuje różnicę w podsumowaniu.
Aktualizacja to **zmiana backendu**, nie rutynowy bump:

1. Przeczytaj informacje o wydaniu i zmiany łamiące.
2. Zaktualizuj `PB_VERSION` i `PB_SHA256` (D-02).
3. Uruchom testy integracyjne (T-06..T-09).
4. Wdróż na staging, wykonaj smoke test, dopiero potem produkcja.
5. Workflow nie tworzy issue automatycznie — treść przygotowaną w podsumowaniu
   zgłasza człowiek (AGENTS.md §3).

### 5.4 SQLite WAL i blokady zapisu (#559)

PocketBase trzyma bazę w jednym pliku SQLite w trybie WAL: zapisy trafiają do
`data.db-wal`, a czytelnicy nie blokują pisarza. Rosnący WAL albo powtarzające
się `database is locked` / `SQLITE_BUSY` w logach kontenera `api` znaczą, że
zapis czeka na zwolnienie blokady (długa transakcja, wolne I/O, równoległy backup).

```bash
DC="docker compose --env-file .env -f infra/docker/docker-compose.yml"

# Rozmiar bazy i WAL-a w wolumenie pb_data
$DC exec api ls -lh /pb/pb_data/data.db /pb/pb_data/data.db-wal

# Ile razy zapis czekał na blokadę (tylko licznik - bez treści rekordów)
$DC logs api | grep -c -E 'database is locked|SQLITE_BUSY'
```

- WAL rośnie przy intensywnych zapisach i maleje po checkpoincie. **Nie kasuj**
  `data.db-wal` / `data.db-shm` ręcznie.
- Powtarzające się blokady → sprawdź wolne miejsce na dysku (§ 5.2 B), długie
  transakcje i czas backupu; do zgłoszenia dołącz fragment logu bez danych
  osobowych (ADR-0010). #559 dodaje indeksy pod API Rules i przenosi sprzątanie
  czatu do transakcji, żeby skrócić czas trzymania blokady zapisu.
- Logi API nie zawierają treści rekordów ani pełnych adresów e-mail; przy
  diagnozie też ich nie wklejaj.

**Batch API (`/api/batch`) dla workerów** to osobna decyzja, jeszcze nie
wdrożona: najpierw pomiar k6 z #558, potem decyzja, czy workery mają łączyć
operacje w jedno żądanie, czy wystarczą krótsze transakcje i indeksy z #559.


## 6. Migracje bazy

> Zweryfikowano: 2026-10-26 · 31a4bad · deweloper

```bash
DC="docker compose --env-file .env -f infra/docker/docker-compose.yml"

# Stan: entrypoint przy starcie wypisuje liczbę plików i wynik migrate up.
# Ponowny start na aktualnej bazie daje "No new migrations to apply."
$DC logs api | grep -E "entrypoint|migrations"

# Wykonaj ręcznie (normalnie robi to entrypoint przy starcie kontenera)
$DC exec api /pb/pocketbase migrate up \
  --dir=/pb/pb_data --migrationsDir=/pb/pb_migrations \
  --encryptionEnv=PB_ENCRYPTION_KEY

# Porządki w _migrations po USUNIĘCIU pliku migracji (nie w normalnym wdrożeniu)
$DC exec api /pb/pocketbase migrate history-sync \
  --dir=/pb/pb_data --migrationsDir=/pb/pb_migrations \
  --encryptionEnv=PB_ENCRYPTION_KEY

# Kontrola kompatybilności wstecz (przed rollbackiem i w PR)
node scripts/check-migration-compat.mjs
```

> PocketBase 0.40.5 **nie ma** podkomend `history` ani `up --dry-run`
> (potwierdzone na binarcie; patrz ADR-0011). Stan odczytujemy z logów
> entrypointu, a `history-sync` służy wyłącznie do czyszczenia wpisów
> po skasowanym pliku migracji.

Skrypt `check-migration-compat.mjs` analizuje sekcje `up` plików
`apps/api/migrations/*.js` i blokuje usunięcie pola/kolekcji oraz zmianę typu
pola. To heurystyka — przy wątpliwości decyduje człowiek (AGENTS.md § 13 pkt 2).
Gdy `--from` jest tagiem obrazu, a nie refem gita (`sha-*`, tag drill), skrypt
nie przerywa rollbacku: wypisuje ostrzeżenie i analizuje bieżący katalog migracji.
Zasady pisania migracji: `apps/api/migrations/README.md`.

**Wynik ćwiczenia runtime (2026-10-26):** po starcie stosu i po deployu log API
zawierał `[entrypoint] migracje zastosowane`; `check-migration-compat.mjs`
zwrócił `OK: brak naruszeń kompatybilności (10 plików migracji; po scaleniu
mastera 11)`, a rollback do poprzedniego `IMAGE_TAG` przeszedł smoke test 9/9.
Na serwerze bez Node kontrola uruchamia się w kontenerze bieżącego obrazu API
(`--entrypoint node`).

**Zasady:**
1. Migracja uruchamia się automatycznie przy starcie kontenera — nie trzeba jej wywoływać ręcznie na produkcji.
2. Migracja musi być **idempotentna** i przechodzić na **czystej** bazie (test `T-06`).
3. Zmiany nieodwracalne (usunięcie pola/kolekcji) rozkładamy na dwa wydania.
4. Migracja, która nie przechodzi na czystej bazie, **blokuje merge** w CI.
5. **Nigdy** nie edytujemy migracji, która trafiła już na produkcję — piszemy nową.

## 7. Częste problemy

> Zweryfikowano: 2026-10-25 · 38552d8 · deweloper

Najpierw ustaw `DC` (skopiuj tę linię raz na sesję; uruchamiaj z katalogu repozytorium):

```bash
DC="docker compose --env-file .env -f infra/docker/docker-compose.yml"
```

W tabeli `$DC` oznacza polecenie z bloku powyżej.

| Objaw | Przyczyna | Rozwiązanie |
| --- | --- | --- |
| Aplikacja biała po `$DC up -d` | brak `VITE_PB_URL` w buildzie frontendu | zmienne `VITE_*` wstrzykiwane w **czasie budowy**; przebuduj obraz |
| Stara wersja w przeglądarce | service worker serwuje stary cache | DevTools → Application → Service Workers → Unregister; wyczyść cache |
| Kod OTP odrzucany natychmiast | brak `TZ=UTC` w kontenerze API | ustaw `TZ=UTC` w `.env` i `$DC up -d --force-recreate api` |
| Brak e-maili z kodem | SMTP nie skonfigurowane albo trafia do spamu | `$DC logs api \| grep -i mail`; sprawdź tabelę `email_messages`; skonfiguruj SPF/DKIM/DMARC |
| `404` po odświeżeniu `/spiewnik/barka` | brak fallbacku SPA w Caddy | sprawdź sekcję `handle` w `Caddyfile` (zadanie `D-04`) |
| `/admin/` puste, assety 404 | zły `base` w Vite dla admina | `base: '/admin/'` w `apps/admin/vite.config.ts` |
| Migracja nie przechodzi | konflikt schematu albo brak wolumenu | `$DC logs api` (linia `[entrypoint] migracje...`); sprawdź, czy `pb_data` jest zapisywalne |
| Wolumen `pb_data` pusty po restarcie | brak nazwanego wolumenu w compose | popraw `volumes:` i **nie** używaj `down -v` |
| Brak miejsca na dysku | logi i backupy | rotacja logów Dockera; retencja backupów (§ 3.2); szczegóły w § 12(b) |
| Użytkownik nie dostaje maila, ale API zwraca sukces | 10 nieużytych, niewygasłych kodów dla tego adresu — PocketBase używa najstarszego rekordu i nie wysyła nowej wiadomości | sprawdź liczbę rekordów w `_otps` dla tego adresu; UI musi wymuszać cooldown 60 s; patrz [ADR-0011](../adr/0011-pocketbase-0-40-ustalenia.md) |
| Powiadomienia push nie docierają | brak kluczy VAPID, martwy worker albo pusta kolejka | 1) `$DC ps push-worker` — kontener działa? 2) klucze `VAPID_*` w `.env` ustawione? (brak = funkcja celowo wyłączona, ADR-0012 § 9) 3) wiersze `push_outbox` z pustym `sent_at` i `attempts < 5` istnieją? 4) `$DC logs push-worker` — błędy wysyłki i `last_error` w kolejce |
| Feed iCal zwraca 404 po zmianie tokenu | patrz [`sekrety.md`](sekrety.md) (rotacja `pilgrimages.ical_token`) | użytkownik musi dodać kalendarz ponownie z nowym adresem |
| Caddy na stagingu `unhealthy`, deploy czeka na `/healthz` | Basic Auth obejmował `/healthz` | `infra/caddy/staging.caddy` musi mieć `@protected not path /healthz` |
| Smoke po deployu dostaje `429` na `request-otp` | stały adres testowy trafił w limit OTP per e-mail | skrypt używa unikalnego `SMOKE_EMAIL`; nie ustawiaj stałego adresu |
| 429 przy wysyłce kodu dla całej grupy naraz | wbudowany limiter kluczuje po adresie IP, a pielgrzymi dzielą jedno WiFi | poluzuj próg IP w ustawieniach `RateLimits` (nie wyłączaj) i polegaj na limitach per e-mail z hooka |
| Backup kończy się sukcesem, ale brakuje zdjęć | skopiowano tylko `data.db`, pominięto `storage/` | skrypt `infra/scripts/backup.sh` musi kopiować cały wolumen; zweryfikuj zawartość archiwum (zadanie `D-15`) |
| Wszyscy użytkownicy wylogowani po wdrożeniu | zmieniono/utracono klucz podpisu tokenów w `pb_data` | odtwórz wolumen z backupu; klucz **musi** być w backupie |

### 7.1 Progi OTP

Wartości są kompromisem między ochroną przed spamem a dostępem pielgrzymów
dzielących jedno WiFi. Zmiana progu to zmiana migracji i testu integracyjnego,
nie ustawienie w panelu `/_/` (ADR-0002 pkt 3).

| Zakres | Próg | Egzekwuje | Skutek przekroczenia |
| --- | --- | --- | --- |
| IP — `request-otp` | 100 żądań / 60 s | wbudowany limiter PocketBase (`RateLimits`) | `429` (UI: Odczekaj do 1 minuty; PocketBase nie wysyła `Retry-After`) |
| IP — `auth-with-otp` | 200 żądań / 60 s | wbudowany limiter PocketBase (`RateLimits`) | `429` |
| E-mail — ponowna wysyłka | 1 żądanie / 60 s | hook `B-08` (`OTP_COOLDOWN_SECONDS`) | `429` Odczekaj N s… |
| E-mail — wysyłki | 60 żądań / h | hook `B-08` (`OTP_MAX_PER_HOUR`) | `429` Odczekaj N s… (nieosiągalne przy cooldownie 60 s) |
| Próby wpisania kodu | 5 prób / 180 s | rdzeń PocketBase (zahardkodowane) | odrzucenie; wymagany nowy kod |

> **Uwaga:** progi i zasada „blokada maks. 1 minuta” wynikają z
> [ADR-0056](../adr/0056-limity-otp-i-czas-oczekiwania.md) i są pilnowane testem
> `tests/unit/security/otp-limits-contract.spec.ts`. Nie zmieniaj ich bez nowego ADR.

### 7.2 Procedura „429 dla całej grupy"

Objaw: wielu pielgrzymów w jednym autokarze lub na jednej parafii dostaje `429`
przy wysyłce kodu, bo dzielą jeden publiczny adres IP.

1. **Potwierdź przyczynę:** w logach Caddy i API sprawdź, że żądania pochodzą
   z jednego IP i że to limiter IP, a nie limit per e-mail.
2. **Nie wyłączaj limitera.** Wyłączenie „na wyjazd" zostawia endpoint OTP bez
   ochrony i jest incydentem procesu.
3. **Podnieś próg czasowo w migracji** (nie w panelu): dla okna wyjazdu ustaw
   `*:requestOTP` z `100/60 s` na np. `200/60 s` i `*:authWithOTP` z `200/60 s`
   na np. `300/60 s`, zachowując limity per e-mail (`1/60 s`, `60/h`) i limit prób `5/180 s`.
4. **Wdróż i sprawdź:** 101. żądanie z tego samego IP powinno przejść; test NAT
   (dwa konta z jednego IP) musi nadal działać.
5. **Przywróć wartości po wyjeździe** nową migracją — nie edytuj migracji, która
   trafiła już na produkcję.
6. **Zapisz zmianę** w rejestrze operacyjnym i poinformuj organizatora, że
   uczestnicy powinni zalogować się przed wyjazdem, jeśli to możliwe.

```bash
DC="docker compose --env-file .env -f infra/docker/docker-compose.yml"
# Sprawdzenie stanu migracji (log entrypointu) i restart API po wdrożeniu zmiany
$DC logs api | grep -E "entrypoint|migrations"
$DC up -d --force-recreate api
```

## 8. Dostęp awaryjny do bazy

> Zweryfikowano: 2026-10-25 · 38552d8 · administrator danych

Panel `/_/` jest zablokowany publicznie, a port 8090 nie jest publikowany na hoście
(w `docker-compose.yml` tylko Caddy wystawia 80/443). Tunel SSH celuje w adres
kontenera API w sieci Dockera:

```bash
# 1. Na serwerze (w katalogu repozytorium) ustal adres kontenera API:
docker compose --env-file .env -f infra/docker/docker-compose.yml exec -T api hostname -i
# -> np. 172.18.0.5; po restarcie API ustal adres ponownie

# 2. Z komputera utrzymującego otwórz tunel na ten adres:
ssh -L 8090:<adres-kontenera>:8090 deploy@<serwer>

# 3. W przeglądarce: http://localhost:8090/_/
```

Tunel omija Caddy i trafia wprost do kontenera `api`. Po zakończeniu zamknij sesję
SSH — nie zostawiaj tunelu w tle.

Każde użycie panelu do ręcznej zmiany danych jest **incydentem procesu** — wynik
trzeba przepisać do migracji, inaczej zniknie przy następnym wdrożeniu.

## 9. Rotacja sekretów

> Zweryfikowano: 2026-10-25 · 38552d8 · administrator danych

Pełny inwentarz — nazwy, miejsce przechowywania, właściciel, okres rotacji, blast
radius, procedury wymiany z komendami, weryfikacja „stare nie działa", kalendarz
i rejestr rotacji — jest w [`sekrety.md`](sekrety.md). Ten dokument **nie duplikuje**
tabeli.

**Po rotacji:** sprawdź, czy stare poświadczenia nie działają. Sekret, o którym nie
wiesz, czy został unieważniony, jest sekretem aktywnym. Każdy nowy sekret wymaga
wiersza w [`sekrety.md`](sekrety.md) w tym samym Pull Requeście.

## 10. Kontakt i eskalacja

> Zweryfikowano: 2026-10-25 · 38552d8 · utrzymujący system

Role i zastępcy są zdefiniowani w [`incydenty.md`](incydenty.md) § 1; lista
nazwisk i numerów jest w menedżerze haseł zespołu, nie w repozytorium.

| Sytuacja | Rola odpowiedzialna | Zastępca | Czas reakcji |
| --- | --- | --- | --- |
| System niedostępny w trakcie pielgrzymki | koordynator incydentu (utrzymujący) + organizator | druga osoba techniczna | natychmiast |
| Podejrzenie wycieku danych | koordynator incydentu → administrator danych (Ordynariat) | zastępca koordynatora | natychmiast; zgłoszenie do organu w 72 h |
| Błąd uniemożliwiający zapis uczestnika | koordynator incydentu (utrzymujący) | druga osoba techniczna | tego samego dnia |
| Prośba o usunięcie danych | administrator danych | koordynator incydentu | 30 dni |
| Nowa podatność krytyczna | administrator systemu | koordynator incydentu | 7 dni (R-12) |
| Incydent z danymi osobowymi | administrator danych | zastępca wyznaczony pisemnie | natychmiast, procedura [`incydenty.md`](incydenty.md) |

Zasady eskalacji:

1. **Kto odbiera alert:** utrzymujący system — wszystkie alerty z § 5 trafiają do niego.
2. **Kto decyduje o rollbacku:** utrzymujący system samodzielnie, gdy awaria zaczęła się
   po wdrożeniu i restart nie pomógł (§ 12(a), § 2.4).
3. **Kto kontaktuje administratora danych:** utrzymujący system — przy każdym podejrzeniu
   wycieku oraz przed odtworzeniem backupu na produkcji (§ 4.3, § 12(e), § 12(f)).
4. **Noc i weekend:** alerty krytyczne (niedostępność, 5xx) budzą telefonem; reszta czeka
   do rana. Jeśli utrzymujący jest nieosiągalny przez 1 h, organizator dzwoni do
   administratora danych, który wyznacza zastępstwo z listy kontaktów.
5. **Deweloper** jest wzywany, gdy przyczyna leży w kodzie (nieudana migracja, błąd
   wydania) — utrzymujący przekazuje mu logi i numer wydania.

## 11. Pierwsze 10 minut po awarii w trakcie pielgrzymki

> Zweryfikowano: 2026-10-25 · 38552d8 · utrzymujący system

> Cel: w 10 minut ustalić, czy padł serwer, i dać organizatorowi komunikat. Szczegóły w § 12.

Najpierw ustaw `DC` (skopiuj tę linię raz na sesję; z katalogu repozytorium):

```bash
DC="docker compose --env-file .env -f infra/docker/docker-compose.yml"
```

1. Potwierdź awarię: `curl -s -o /dev/null -w "%{http_code}" https://<domena>/healthz` — sukces: `200`.
2. Stan kontenerów: `$DC ps` — sukces: wszystkie `running (healthy)`.
3. Zasoby: `df -h / && free -m` — sukces: ponad 20% wolnego miejsca i wolna pamięć.
4. Logi (ostatnie 50 linii): `$DC logs --tail=50 caddy api` — sukces: widać przyczynę (5xx, OOM, restart).
5. Restart TYLKO jednego kontenera: `$DC up -d <usługa>` — sukces: `healthy` w `ps`.
6. Komunikat do organizatora (kanał: telefon lub SMS; nadaje: utrzymujący): co nie działa, co robimy, kiedy następna wiadomość (za 30 min).
7. Rollback (§ 2.4), gdy padło po wdrożeniu i restart nie pomógł — decyduje utrzymujący.
8. Restore (§ 4.3), gdy baza uszkodzona albo miejsca nie da się odzyskać — decyzja z administratorem danych.

## 12. Scenariusze awarii

> Zweryfikowano: 2026-10-25 · 38552d8 · utrzymujący system

### 12.1 Serwer nie odpowiada w trakcie pielgrzymki

**Objawy:** `/healthz` nie odpowiada, uczestnicy nie mogą się zalogować, organizator zgłasza „nic się nie ładuje".

**Kroki:**

```bash
DC="docker compose --env-file .env -f infra/docker/docker-compose.yml"
curl -s -o /dev/null -w "%{http_code}\n" https://<domena>/healthz
$DC ps
df -h / && free -m
$DC logs --tail=50 caddy api
$DC up -d <usługa>   # tylko ta, która jest down/unhealthy
```

**Kryterium sukcesu:** `/healthz` zwraca `200`, a `$DC ps` (z bloku powyżej) pokazuje wszystkie
kontenery `healthy`. Potwierdź jednym zapisem testowym w panelu organizatora.

**Czego nie robić:** nie restartuj całego stacka naraz (tracisz logi przyczyny),
nie zmieniaj konfiguracji „na czuja" w trakcie pielgrzymki, nie ukrywaj awarii
przed organizatorem.

### 12.2 Brak miejsca na dysku

**Objawy:** alert „poniżej 20% wolnego", błędy zapisu w logach API, backupy padają.

**Kroki:**

```bash
df -h /
du -sh /var/lib/docker/containers/* | sort -h | tail -5
docker system prune -f --volumes=false   # tylko nieużywane obrazy i sieci
ls -lt /var/backups/ordynariat/ | tail -10
# usuń backupy starsze niż retencja z § 3.2, np.:
find /var/backups/ordynariat/ -name "*.age" -mtime +14 -delete
df -h /
```

**Kryterium sukcesu:** ponad 20% wolnego miejsca i udany backup ręczny
(`./infra/scripts/backup.sh`) po sprzątaniu.

**Czego nie robić:** NIE usuwaj wolumenu `pb_data`, NIE usuwaj ostatniego dobrego
backupu, NIE używaj `docker compose down -v`, NIE kasuj logów bieżącej awarii
przed diagnozą.

### 12.3 Domena wygasła albo DNS się zepsuł

**Objawy:** `curl` na IP działa, na domenę nie; przeglądarka pokazuje błąd certyfikatu
albo „nie można odnaleźć serwera"; zewnętrzny monitor krzyczy, a kontenery są zdrowe.

**Kroki:**

```bash
nslookup <domena> 8.8.8.8
curl -sk -o /dev/null -w "%{http_code}\n" https://<adres-IP>/healthz
# sprawdź datę wygaśnięcia domeny i certyfikatu:
whois <domena> | grep -i expir
echo | openssl s_client -connect <domena>:443 2>/dev/null | openssl x509 -noout -dates
```

**Kryterium sukcesu:** domena rozwiązuje się na adres serwera, certyfikat ważny,
`/healthz` przez domenę zwraca `200`. Awaryjnie (do czasu przedłużenia): dostęp
przez adres IP z tymczasowym certyfikatem + komunikat do organizatora, że adres
tymczasowy obowiązuje do odwołania.

**Czego nie robić:** nie przedłużaj domeny „na szybko" cudzą kartą bez zgody
administratora danych, nie wyłączaj wymuszania HTTPS na stałe, nie zostawiaj
dostępu po IP jako rozwiązania docelowego.

### 12.4 Nieudana aktualizacja PocketBase

**Objawy:** po wdrożeniu kontener `api` jest w pętli restartów, w logach błąd migracji
albo niezgodność schematu; smoke test pada na krokach 4–6 z § 2.5.

**Kroki:**

```bash
DC="docker compose --env-file .env -f infra/docker/docker-compose.yml"
$DC logs --tail=100 api
# jeśli przyczyna to wydanie, a nie dane: rollback obrazu
DEPLOY_ENV=production BASE_URL=https://<domena> \
  ./infra/scripts/rollback.sh <poprzedni_tag> --reason "nieudane wydanie"
bash infra/scripts/smoke.sh https://<domena>
```

**Kryterium sukcesu:** stack na poprzednim tagu przechodzi pełny smoke test (§ 2.5),
a migracje z nieudanego wydania nie zostawiły połowicznego schematu (porównaj
log `[entrypoint] migracje...` ze stanem sprzed wdrożenia).

**Czego nie robić:** nie edytuj migracji, która trafiła na produkcję (napisz nową,
§ 6 pkt 5); nie odtwarzaj backupu, jeśli wystarczy rollback obrazu — backup to
ostateczność, bo cofa też dane użytkowników. Backup odtwarzaj tylko, gdy migracja
nieodwracalna uszkodziła schemat (§ 4.3, za zgodą administratora danych).

### 12.5 Backup uszkodzony

**Objawy:** alert „wiek backupu powyżej 26 h", plik podejrzanie mały, błąd odszyfrowania
albo rozpakowania, `integrity_check` zwraca coś innego niż `ok`.

**Kroki:** po nowym logowaniu najpierw `sudo -i`. Klucz `age` z menedżera haseł
skopiuj na serwer tylko na czas analizy, do `/root/.age/ordynariat.txt` (tak jak
w § 4.3), a po sprawdzeniu usuń go z serwera. W `<pełna nazwa pliku>` wpisz pełną
nazwę podejrzanego backupu, np. `backup-2026-12-21_0200-daily.tar.gz.age`.

```bash
ls -lh /var/backups/ordynariat/ | tail -5
BACKUP=/var/backups/ordynariat/<pełna nazwa pliku>
age -d -i /root/.age/ordynariat.txt "$BACKUP" | tar -tzf - | head
KATALOG="$(mktemp -d)"
if ( set -o pipefail; age -d -i /root/.age/ordynariat.txt "$BACKUP" | tar -xzf - -C "$KATALOG" --strip-components=1 ) && [ -s "$KATALOG/data.db" ]; then
  sqlite3 "$KATALOG/data.db" "PRAGMA integrity_check;"
else
  echo "BŁĄD: kopia nie dała się odszyfrować albo rozpakować"
fi
```

Jak czytać wynik: `integrity_check` zwraca `ok` = kopia jest spójna; każdy inny
wynik albo błąd oznacza uszkodzenie. `backup.sh` pakuje katalog roboczy kopii, więc
`data.db` leży na wierzchu archiwum (stąd `--strip-components=1`). Gdy odszyfrowanie
albo rozpakowanie się nie udało, `sqlite3` nie jest w ogóle uruchamiane i widzisz
`BŁĄD: ...`: bez tego zabezpieczenia `sqlite3` utworzyłby pusty plik, a
`integrity_check` powiedziałby `ok`. Rozpakowane dane to dane osobowe: usuń katalog
`KATALOG` zaraz po analizie. Gdy kopia nie jest już potrzebna:

```bash
rm -rf "$KATALOG"
```

Na koniec usuń klucz z serwera:

```bash
shred -u /root/.age/ordynariat.txt
```

Świeży backup ręczny, z katalogu repozytorium:

```bash
cd /srv/ordynariat
./infra/scripts/backup.sh --label "po-wykryciu-uszkodzenia"
```

**Kryterium sukcesu:** `integrity_check` zwraca `ok`, archiwum zawiera `data.db`
i katalog `storage/`, a świeży backup ręczny przeszedł oba warianty (§ 3.2).

**Czego nie robić:** nie kasuj „podejrzanego" backupu, dopóki nie masz potwierdzonej
dobrej kopii; nie odtwarzaj produkcji z niesprawdzonego archiwum. Gdy ostatnia
dobra kopia jest starsza niż doba: natychmiast zgłoś to administratorowi danych
i wykonaj świeży backup ręczny przed jakąkolwiek operacją na bazie.

### 12.6 Wyciek sekretu

**Objawy:** sekret (klucz API, hasło, klucz SSH) trafił do repozytorium, logów albo
maila; podejrzane logowania; alert dostawcy o wycieku klucza.

**Kroki (skrót procedury R-14; pełna w rejestrze incydentów R-13):**

```bash
DC="docker compose --env-file .env -f infra/docker/docker-compose.yml"
# 1. Unieważnij sekret u dostawcy (panel dostawcy, GitHub Secrets, authorized_keys)
```

**2. Zabezpiecz dowody** przed zmianą `.env` i każdym `up`: [`incydenty.md`](incydenty.md)
krok 2. Każde `up` po zmianie `.env` odtwarza kontener i kasuje jego logi.

**3. Wprowadź nowy sekret** do `.env` serwera i wdróż go dokładnie według
[`sekrety.md` § 6](sekrety.md#6-procedura-awaryjna-podejrzenie-wycieku) krok 3 — każdy
sekret ma własne usługi do odtworzenia. `PB_ENCRYPTION_KEY` wdrażaj wyłącznie według
[`sekrety.md` § 4.2](sekrety.md#42-pbencryptionkey): nowa wartość w `.env` i `up`
zatrzymuje API.

```bash
# 4. Sprawdź, czy stary sekret nie działa (negatywny test dostępu)
```

Nie używaj `$DC up -d` bez nazw usług: uruchomiłoby to także Caddy zatrzymany
celowo w kroku 1 incydentu ([`incydenty.md`](incydenty.md)); nazwij usługi według
sekretu ([`sekrety.md`](sekrety.md) § 1 i § 4).

Następnie zapisz incydent w rejestrze z [rodo.md § 10](rodo.md) (data wykrycia,
przyczyna, zakres, działania, wnioski) i zgłoś administratorowi danych
**natychmiast** — on ocenia obowiązek zgłoszenia do organu w 72 h.

**Kryterium sukcesu:** stary sekret nie działa (sprawdzone), nowy działa, wpis
w rejestrze incydentów uzupełniony, administrator danych powiadomiony.

**Czego nie robić:** nie „sprzątaj" logów przed analizą (dowody), nie commituj
poprawki zawierającej nowy sekret, nie ukrywaj wycieku — historia gita pamięta
wszystko, sekret w historii jest sekretem spalonym.

## 13. Kalendarz przeglądów

> Zweryfikowano: 2026-10-25 · 38552d8 · utrzymujący system

| Co | Jak często | Kto | Gdzie zapisujemy wynik |
| --- | --- | --- | --- |
| Test odtworzenia backupu na stagingu | kwartalnie | utrzymujący system | § 4.4 (rejestr testów odtworzenia) |
| Przegląd reguł dostępu | przy każdym wydaniu i przed sezonem pielgrzymkowym | deweloper z utrzymującym system | opis PR-a i wpis w rejestrze incydentów, jeśli znaleziono lukę |
| Rotacja sekretów | według inwentarza sekretów (R-14) | administrator danych z utrzymującym system | inwentarz sekretów poza repozytorium |
| Przegląd wydań PocketBase | miesięcznie | deweloper | issue z decyzją „aktualizujemy / zostajemy" |
| Ćwiczenie procedury incydentów | rocznie | utrzymujący system z administratorem danych | notatka z ćwiczenia u administratora danych |
| Kontrola dostępu do serwera (klucze SSH, konta) | półrocznie | utrzymujący system | lista kont na serwerze, nieuprawnione usunięte |

## 14. Ustawienia repozytorium (ochrona gałęzi master)

> Zweryfikowano: 2026-10-25 · fde1473 · utrzymujący system

Ustawienia zmienia człowiek w panelu GitHub (AGENTS.md § 3) — agent przygotowuje
instrukcję i pliki, nie klika w ustawieniach. Bezpośredni push na master jest
zabroniony; zmiany wchodzą wyłącznie przez Pull Request.

Wymagane checki (dokładnie nazwy jobów z .github/workflows/ci.yml):

- `changes` — wykrywanie PR-ów czysto dokumentacyjnych (pomija ciężkie joby)
- `docs`
- `api-docs`
- `lint`
- `typecheck`
- `test`
- `quality`
- `build`
- `android-build` — [LEGACY] (kod Android/Cordova zachowany, weryfikacja samego artefaktu www)
- `docker`
- `integration` — wynik zbiorczy 4 shardów testów integracyjnych
- `e2e` — wynik zbiorczy 4 shardów E2E i bramka `check-e2e-required.mjs`
- `lighthouse`
- `commits`

Zadań `integration-shards` i `e2e-shards` nie wpisuj na listę: raportują się osobno dla
każdego sharda, a ich wynik zbierają `integration` i `e2e`.

Joby manualne i [LEGACY] (nie blokują PR): workflow android-emulator.yml jest
oznaczony jako [LEGACY] z wyłączonym harmonogramem nocnym (cron usunięty po
awarii brakującego sdkmanager na ubuntu-26.04; uruchamiany wyłącznie ręcznie
przez workflow_dispatch, kod emulatora zachowany bez usuwania). Wymaga runnera
z KVM; nie jest wpisany na listę wymaganych checków. Podobnie job
android-release w release.yml pozostaje jako [LEGACY].

Do włączenia w GitHubie: Require a pull request before merging, Require status
checks to pass (lista powyżej), Require branches to be up to date, zakaz force
push i usuwania gałęzi, Do not allow bypassing. Wyjątek: pierwszy commit
inicjalizujący repozytorium, wykonany przez właściciela. Zmiana nazwy joba bez
aktualizacji tej listy cicho znosi bramkę — pilnuje tego
tests/unit/ci/branch-protection.test.mjs.

## 15. Lustro modeli na Cloudflare R2 i fallback Workers AI (ADR-0098)

> Zweryfikowano: 2026-12-15 · 70a3ec7 · utrzymujący system (skrypt i konfiguracja przygotowane, nieuruchomione na Cloudflare)

Pliki modeli mogą być serwowane z Cloudflare R2 przez custom domain (ADR-0098).
Bez `VITE_MODEL_MIRROR_URL` nadal działa dotychczasowe lustro `/models` z ADR-0082 —
zmienna jest opcjonalna i pusta nie zmienia zachowania aplikacji.

### 15.1 Przygotowanie R2 i wgranie lustra

1. Utwórz bucket R2 (np. `ordynariat-models`) i podepnij do niego custom domain
   (np. `models.example.org`). Domena `r2.dev` jest tylko do testów (rate limit).
2. Skonfiguruj CORS bucketa: dozwolone origin aplikacji, metody `GET` i `HEAD`,
   dozwolony nagłówek `Range`, odsłonięte nagłówki `Content-Range`, `Accept-Ranges`,
   `Content-Length`, `ETag`, `Content-Type`.
3. Zaloguj wranglera (`npx wrangler login`) albo ustaw `CLOUDFLARE_API_TOKEN` tylko w
   środowisku użytkownika. **Nie zapisuj tokenu w repozytorium ani w `.env` wgrywanym do repo.**
4. Upewnij się, że `infra/models/data/` jest pełne (np. `docker compose --env-file .env -f infra/docker/docker-compose.yml up -d models`),
   a potem przejrzyj i wykonaj wgranie obecnego lustra:

   ```bash
   node infra/scripts/sync-models-r2.mjs --bucket ordynariat-models --dry-run
   node infra/scripts/sync-models-r2.mjs --bucket ordynariat-models
   # opcjonalny prefiks kluczy (wtedy VITE_MODEL_MIRROR_URL=https://models.example.org/models):
   node infra/scripts/sync-models-r2.mjs --bucket ordynariat-models --prefix models
   ```

   Skrypt czyta `infra/models/manifest.txt` i wgrywa pliki z `infra/models/data/` przez
   `wrangler r2 object put <bucket>/<repo>/<plik> --file <plik> --remote --content-type <typ>
   --cache-control "public, max-age=31536000, immutable"`. Brakujące lokalnie pliki pomija
   z ostrzeżeniem. Kolejność i klucze odpowiadają ścieżkom `/models/<repo>/<plik>` oraz
   `/models/<repo>@<rewizja>/<plik>` (ADR-0082).
5. Sprawdź pobieranie z R2 (pełny plik i zakres Range):

   ```bash
   curl -sI https://models.example.org/onnx-community/Qwen3-0.6B-ONNX/config.json
   curl -s -r 0-1023 -o /dev/null -w '%{http_code}\n' \
     https://models.example.org/onnx-community/Qwen3-0.6B-ONNX/onnx/model_q4f16.onnx
   ```

   Oczekiwane: `200`/`206`, `Cache-Control: public, max-age=31536000, immutable`
   oraz nagłówki CORS dla originu aplikacji.
6. W `.env` (lokalnie) lub GitHub Variables (release) ustaw:
   - `VITE_MODEL_MIRROR_URL=https://models.example.org` — adres lustra w buildzie web,
   - `MODEL_MIRROR_ORIGIN=https://models.example.org` — origin dopisywany do `connect-src`
     CSP w Caddy. Meta CSP w buildzie web dodaje origin automatycznie z `VITE_MODEL_MIRROR_URL`.
   Przebuduj obraz aplikacji web. Puste wartości przywracają `/models` na własnym serwerze.
7. Pamiętaj o limicie cache CDN Free: **512 MB na plik**. Większe pliki (np. standard
   ok. 570 MB, Mały ok. 1,03 GB, Średni ok. 1,17 GB) są serwowane bezpośrednio z R2 bez
   cache edge — R2 nadal obsługuje Range i ma darmowy egress.
8. Po zmianie manifestu ponów `sync-models-r2.mjs`. Stare obiekty w buckecie można usunąć
   przez `npx wrangler r2 object delete <bucket>/<klucz> --remote`.

### 15.2 Fallback inferencji Workers AI

Asystent odpowiada lokalnym modelem; gdy guard pamięci/WebGPU uzna go za niedostępny lub
za słaby, a Cloudflare AI jest włączone w panelu admina (konfiguracja i klucz z ADR-0080),
klient używa istniejących tras `/api/ordynariat/ai/cloudflare/status` i `/chat` przez proxy
PocketBase. Gdy chmura jest wyłączona w panelu admina, użytkownik widzi komunikat i zostaje
przy modelu lokalnym. Żadnych nowych sekretów ani wdrożeń Cloudflare nie wymaga ten krok;
DPA/SCC z Cloudflare trzeba potwierdzić przed produkcją ([rodo.md](rodo.md)).
