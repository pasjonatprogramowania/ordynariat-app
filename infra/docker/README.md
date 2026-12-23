# infra/docker — uruchomienie API (PocketBase 0.40.5)

Podstawowy `docker-compose.yml` to wariant **produkcyjny/CI**; `docker-compose.override.yml`
to wariant **deweloperski** (publikacja portu 8090 na hoście).

Realizuje [ADR-0011 § 1, 2 i 8](../../docs/adr/0011-pocketbase-0-40-ustalenia.md)
oraz [ADR-0009 § 4–6](../../docs/adr/0009-cicd-github-actions.md).

## Obraz

Własny obraz (`apps/api/Dockerfile`) — PocketBase **nie ma oficjalnego obrazu Docker**.

| Element           | Wartość                                                                 |
| ----------------- | ----------------------------------------------------------------------- |
| Wersja PocketBase | `PB_VERSION=0.40.5` (przypięta, nigdy `latest`)                         |
| Baza obrazu       | `alpine:3.24` (przypięta)                                               |
| Binarka w obrazie | `/pb/pocketbase`                                                        |
| Weryfikacja       | `sha256sum -c` w trakcie buildu — zła suma **przerywa build** kodem ≠ 0 |
| Użytkownik        | nieuprzywilejowany (`pocketbase`), zgodnie z ADR-0009 § 5               |
| Katalog w obrazie | `/pb/pb_data`, `/pb/pb_migrations`, `/pb/pb_hooks`                      |
| Strefa czasowa    | `TZ=UTC` (obraz i kontener)                                             |

Suma SHA256 jest **jedynym** zabezpieczeniem łańcucha dostaw i musi zostać zaktualizowana
przy każdej zmianie `PB_VERSION`. Źródło: plik `checksums.txt` oficjalnego wydania —
<https://github.com/pocketbase/pocketbase/releases/download/v0.40.5/checksums.txt>.
Wartość dla `linux/amd64`:

```
1dbea1b01eb3dfe64953513859d01e759c96650c4e3264fa4eecd54b769382e4  pocketbase_0.40.5_linux_amd64.zip
```

Dla `linux/arm64` suma jest inna (`570baa1c45d2fb92fc0073582b945ca0ece03cbf9837ccabf49a222f99dd02e3`) —
przy budowie na ARM podaj ją jawnie: `--build-arg PB_SHA256=570baa1c...`.

## Porty

| Gdzie                 | Port        | Uwagi                                                              |
| --------------------- | ----------- | ------------------------------------------------------------------ |
| W kontenerze          | `8090`      | zawsze `--http=0.0.0.0:8090`                                       |
| Na hoście — produkcja | **brak**    | API wystawia wyłącznie Caddy (`docs/architecture/operacje.md` § 1) |
| Na hoście — dev       | `8090:8090` | tylko z `docker-compose.override.yml`                              |

Panel `/_/` (diagnostyczny) na produkcji jest niedostępny publicznie — zadanie `D-04`.

## Wolumeny

| Wolumen             | Montowanie          | Zawartość                                                                  |
| ------------------- | ------------------- | -------------------------------------------------------------------------- |
| `pb_data` (nazwany) | `/pb/pb_data`       | `data.db`, `data.db-wal`, `data.db-shm`, `storage/`, klucz podpisu tokenów |
| bind (read-only)    | `/pb/pb_migrations` | `apps/api/migrations` — schema w repo, wyłącznie plikami migracji          |
| bind (read-only)    | `/pb/pb_hooks`      | `apps/api/hooks` — logika spoza CRUD                                       |

Wolumen `pb_data` jest objęty backupem (ADR-0010). **Nigdy `docker compose down -v`** —
to kasuje bazę. Przywracanie: `docs/architecture/operacje.md` § 4.

## Healthcheck

```
wget -qO- http://127.0.0.1:8090/api/health
```

Oczekiwana odpowiedź: `{"code":200,"message":"API is healthy.","data":{}}`.
Ten sam endpoint używa smoke test (E7) i harness testów integracyjnych (E6).

## Pamięć: `GOMEMLIMIT` ↔ `PB_MEM_LIMIT`

| Zmienna        | Typ                                  | Wartość domyślna | Znaczenie                   |
| -------------- | ------------------------------------ | ---------------- | --------------------------- |
| `PB_MEM_LIMIT` | twardy limit kontenera (`mem_limit`) | `512m`           | ile RAM może zająć kontener |
| `GOMEMLIMIT`   | miękki limit procesu Go              | `384MiB`         | ile Go może zająć na stertę |

**Zależność: `GOMEMLIMIT` ≈ 75% `PB_MEM_LIMIT`.** `512m` → `384MiB`.
Zmiana jednej wartości bez drugiej jest błędem:

- `GOMEMLIMIT` za wysokie (np. `512MiB` przy limicie `512m`) → proces wypełnia kontener
  i Gin dostaje OOM-kill, zanim GC zdąży zwolnić pamięć,
- `GOMEMLIMIT` za niskie → Go throttluje (GC pracuje na pełnej mocy), API traci
  przepustowość mimo wolnej pamięci.

Reguła przeliczenia: `GOMEMLIMIT = PB_MEM_LIMIT × 0,75` (przy 512m → 384MiB).

## Uruchomienie

Plik `.env` leży w **katalogu głównym repozytorium**. Compose ładuje `.env` z katalogu
pliku compose, więc podaj go jawnie. Polecenia uruchamiaj z katalogu głównego
repozytorium — wtedy `--env-file .env` wskazuje właściwy plik:

```bash
# produkcja / CI (z katalogu głównego repozytorium)
docker compose --env-file .env -f infra/docker/docker-compose.yml build api
docker compose --env-file .env -f infra/docker/docker-compose.yml up -d
docker compose --env-file .env -f infra/docker/docker-compose.yml ps

# dev (dodatkowo publikuje port 8090)
docker compose --env-file .env \
  -f infra/docker/docker-compose.yml \
  -f infra/docker/docker-compose.override.yml up -d
```

Bez `--env-file` zmienne z `.env` są puste i **build przerywa się błędem** („brak argumentu
builda PB_SHA256”) — to jest zamierzone zachowanie, nie błąd konfiguracji.

Wymagana zmienna: `PB_ENCRYPTION_KEY` — 32 znaki, szyfruje ustawienia PocketBase
(m.in. dane SMTP) w katalogu danych. Wygeneruj: `openssl rand -hex 16` (32 znaki;
wartość base64 ma 44 znaki i entrypoint odrzuci start).
Bez niej PocketBase wystartuje, ale ustawienia zostają **niezaszyfrowane** — na produkcji
zmienna jest obowiązkowa. Rotacja: `docs/architecture/sekrety.md` § 4.2.

`PB_ADMIN_EMAIL` i `PB_ADMIN_PASSWORD` zostają w `.env` serwera: compose wymaga
ich przy każdym starcie, a entrypoint przy każdym starcie aktualizuje konto
superadministratora z tych wartości. Zmiana hasła tylko w panelu `/_/` jest
cofana przy następnym starcie. Rotacja: nowa wartość w `.env` i w menedżerze
haseł, potem `docker compose --env-file .env -f infra/docker/docker-compose.yml up -d --wait api`
([sekrety.md § 4.1](../../docs/architecture/sekrety.md#41-hasło-superusera-pocketbase)).

## Testy negatywne

```bash
# zła suma SHA256 -> build kończy się kodem != 0
docker build --build-arg PB_SHA256=0000000000000000000000000000000000000000000000000000000000000000 \
  -t ordynariat-api:zla-suma apps/api

# brak odwołań do tagu `latest` (zawsze przypięta wersja)
grep -rnE ":[a-z]*latest" infra/docker apps/api/Dockerfile .env.example
```

---

## Compose (D-01): piec uslug

Podstawowy `docker-compose.yml` to wariant **produkcyjny/CI** (obrazy z `ghcr.io`,
tag `IMAGE_TAG`). `docker-compose.override.yml` to wariant **deweloperski**
(build lokalny + porty na hoscie). Uruchomienie: `npm run docker:up`.

| Usluga        | Obraz (prod)                          | Wewnetrznie                    | Porty na hoscie (prod / dev)       |
| ------------- | ------------------------------------- | ------------------------------ | ---------------------------------- |
| `api`         | `ordynariat-api:${IMAGE_TAG}`         | `8090`                         | brak / `8090:8090`                 |
| `web`         | `ordynariat-web:${IMAGE_TAG}`         | `8080` (`/healthz` → 200 `ok`) | brak / brak                        |
| `admin`       | `ordynariat-admin:${IMAGE_TAG}`       | `8080` (`/healthz` → 200 `ok`) | brak / brak                        |
| `push-worker` | `ordynariat-push-worker:${IMAGE_TAG}` | brak portów (worker)           | brak / brak                        |
| `caddy`       | `caddy:2.11.9-alpine` (przypieta)     | `80`/`443`                     | `80`/`443` / `8080:80`, `8443:443` |

W produkcji **tylko `caddy` publikuje porty**. `web` i `admin` sa osiagalne
wylacznie w sieci wewnetrznej `ordynariat`.

## Architektura: reverse_proxy zamiast wspolnych wolumenow

Caddy **nie serwuje plikow statycznych** — kazde zapytanie idzie przez
`reverse_proxy` do nginx wbudowanego w obraz `web`/`admin`:

- `/api/*` → `api:8090` (PocketBase, sciezki bez zmian),
- `/admin/*` → `admin:8080` (**bez stripowania prefiksu** — nginx w obrazie
  admin obsluguje `/admin/` sam, fallback do `/admin/index.html`),
- reszta → `web:8080` (fallback SPA do `/index.html`).

Dzieki temu nie ma wspoldzielonych wolumenow ze statykami ani ryzyka
rozjazdu wersji miedzy Caddy a aplikacja — obraz zawiera dokladnie te pliki,
ktore testowano. Szczegoly routingu: `infra/caddy/README.md`.

## Wolumeny compose

| Wolumen        | Zawartosc                                                       |
| -------------- | --------------------------------------------------------------- |
| `pb_data`      | baza PocketBase (`data.db*`), `storage/`, klucz podpisu tokenow |
| `caddy_data`   | certyfikaty ACME i stan Caddy                                   |
| `caddy_config` | konfiguracja wewnetrzna Caddy                                   |
| `caddy_logs`   | `/var/log/caddy/access.log` (JSON, rotacja 10MiB × 5)           |

Wszystkie wolumeny maja jawne `name`, wiec sa stabilne miedzy dev a produkcja.
**Nigdy `docker compose down -v`** — to kasuje baze. Wolumeny testowe (T-02)
maja odrebne nazwy.

## Healthchecki

| Usluga          | Test                                    | Start              |
| --------------- | --------------------------------------- | ------------------ |
| `api`           | `wget http://127.0.0.1:8090/api/health` | `start_period 20s` |
| `web` / `admin` | `wget http://127.0.0.1:8080/healthz`    | `start_period 10s` |
| `caddy`         | `wget http://127.0.0.1/healthz`         | `start_period 10s` |

Interwal `30s`, timeout `3s`, `retries 5`. `caddy` ma `depends_on` z warunkiem
`service_healthy` na `api`, `web` i `admin`. Polityka restartu: `unless-stopped`
dla wszystkich uslug.

## Limity pamieci

| Usluga  | `mem_limit`             | Uwagi                                        |
| ------- | ----------------------- | -------------------------------------------- |
| `api`   | `${PB_MEM_LIMIT:-512m}` | powiazane z `GOMEMLIMIT` ≈ 75% (patrz wyzej) |
| `web`   | `64m`                   | statyczny nginx                              |
| `admin` | `64m`                   | statyczny nginx                              |
| `caddy` | `128m`                  | reverse proxy                                |

## Logowanie

Wszystkie uslugi: `json-file` z `max-size: 10m`, `max-file: 3` — bez limitu
logi zapelnia dysk (alert z D-16). Caddy dodatkowo pisze access log w JSON do
`caddy_logs` z rotacja `roll_size 10MiB`, `roll_keep 5`. Bez cial zadan —
nie logujemy kodow OTP (ADR-0010).

## Wymagane zmienne

| Zmienna                                | Znaczenie                                                                | Brak =                                  |
| -------------------------------------- | ------------------------------------------------------------------------ | --------------------------------------- |
| `IMAGE_TAG`                            | tag obrazow w `ghcr.io` (na prod konkretna wersja, nie `latest`)         | czytelny blad compose                   |
| `APP_ADDRESS`                          | adres serwisu (`http://localhost` lokalnie, `https://<domena>` na prod)  | czytelny blad compose                   |
| `PB_ADMIN_EMAIL` / `PB_ADMIN_PASSWORD` | konto superadministratora (upsert przy kazdym starcie)                   | blad, nigdy konto z pustym haslem       |
| `VITE_PB_URL`                          | publiczny adres API widziany przez przegladarke (ARG buildu, nie sekret) | domyslnie `http://localhost:8080` w dev |

Sekrety wylacznie ze srodowiska (`.env` nie wchodzi do obrazu ani do repo).

## Wariant lokalny (override)

`docker-compose.override.yml` (tylko dev, **nie na produkcji**):

- buduje obrazy lokalnie (`web.Dockerfile`, `admin.Dockerfile`, `apps/api/Dockerfile`),
- publikuje `8090:8090` (API bezposrednio, do debugowania i testow E6),
- podmienia porty Caddy na `8080:80`, `8443:443` (flaga `!override`, Compose ≥ 2.24),
- `TZ=UTC` dla wszystkich kontenerow (nie zmieniac — wygasanie kodow OTP).

Wejscie lokalnie: `http://localhost:8080`, panel `http://localhost:8080/admin/`.

## Uprawnienia wolumenu `pb_data` (najczestszy blad)

Kontener API dziala jako uzytkownik nieuprzywilejowany (`pocketbase`, UID 1000).
Jesli wolumen `pb_data` powstal z uprawnieniami roota (np. po `sudo docker`),
PocketBase dostaje `permission denied` przy starcie. Naprawa: usunac wolumen
**tylko gdy nie ma w nim danych do zachowania** (`docker volume rm pb_data`)
albo nadac wlasciciela: `docker run --rm -v pb_data:/pb/pb_data alpine
chown -R 1000:1000 /pb/pb_data`. Na produkcji wolumen jest objety backupem
przed kazdym wdrozeniem (D-10, D-15).

## Rozmiary obrazow (lokalny build, 2026-10-25)

| Obraz                  | Rozmiar | Uwaga                                         |
| ---------------------- | ------- | --------------------------------------------- |
| ordynariat-web:local   | 75.6 MB | nginx-unprivileged + dist; powyzej celu 60 MB |
| ordynariat-admin:local | 77.4 MB | jw. + osobny katalog /admin                   |
| ordynariat-api:local   | 204 MB  | PocketBase + nodejs (seed) + migracje/hooki   |

Pomiar: docker images --format '{{.Repository}}:{{.Tag}} {{.Size}}'.
Frontendy przekraczaja orientacyjny cel 60 MB z D-03 (baza nginx ~50 MB),
ale mieszcza sie w limicie pamieci 64 MB - rozmiar dyskowy nie jest bramka.
Jesli rozmiar zacznie rosnac, pierwszy krok to sprawdzenie dist/ i fontow,
dopiero potem zmiana obrazu bazowego (wymaga testu cache/healthcheck).
