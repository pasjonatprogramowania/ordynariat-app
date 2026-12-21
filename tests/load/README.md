# Testy obciążeniowe (k6)

Scenariusze [Grafana k6](https://grafana.com/docs/k6/latest/) dla stosu Ordynariat App.
Decyzja i progi SLA: [ADR-0111](../../docs/adr/0111-testy-obciazeniowe-k6-i-bramki-sla.md).
k6 jest zewnętrzną binarką / obrazem `grafana/k6` — **nie jest** zależnością `npm`
(AGENTS.md § 7).

Uruchamiamy wyłącznie na lokalnym lub testowym stosie. Testy **nie wychodzą** do
zewnętrznych usług: SMTP jest wyłączony (albo wskazuje Mailpit), push nie ma
kluczy VAPID, a dane seeda są fikcyjne (`example.com`).

## Pliki

| Plik                   | Rola                                                                                                      |
| ---------------------- | --------------------------------------------------------------------------------------------------------- |
| `common.js`            | Progi SLA, metryka `server_errors_5xx`, `baseUrl()`, publiczne endpointy.                                 |
| `steady.js`            | 5-minutowy stały ruch mieszany pielgrzymów (plan, pieśni, modlitwy, mapa, aktualności; opcjonalnie czat). |
| `burst.js`             | Skok po powiadomieniu push: `news`, `plan_days`, `events` (`ramping-vus`).                                |
| `seed-load.mjs`        | Idempotentny generator danych przez API PocketBase (uczestnicy, grupy, wiadomości, punkty mapy).          |
| `collect-telemetry.sh` | `docker stats`, rozmiar WAL, otwarte FD i licznik blokad SQLite (bez PII).                                |

## Uruchomienie lokalne

Wymagania: Docker Desktop, Node.js >= 22, k6 (binarka) albo Docker.

```bash
# 1. Stos testowy (E2E) + dane
docker compose -f infra/docker/docker-compose.yml \
  -f infra/docker/docker-compose.override.yml \
  -f infra/docker/docker-compose.e2e.yml up -d --build

# 2. Seed danych obciążeniowych (konto administratora PocketBase)
PB_ADMIN_EMAIL=admin@example.com PB_ADMIN_PASSWORD=... node tests/load/seed-load.mjs

# 3. Scenariusz k6 (BASE_URL to Caddy stosu testowego)
docker run --rm --network host -v "$PWD/tests/load:/scripts:ro" \
  -e BASE_URL=http://127.0.0.1:8080 -e VUS=50 -e DURATION=5m \
  grafana/k6:0.54.0 run /scripts/steady.js

# 4. Telemetria w trakcie lub po teście
API_CONTAINER=ordynariat-e2e-api-1 WAL_PATH=/pb/pb_data/data.db-wal \
  bash tests/load/collect-telemetry.sh
```

Ten sam przebieg można uruchomić ręcznie w GitHub Actions:
`.github/workflows/load-test.yml` (`workflow_dispatch` z wyborem scenariusza).
Workflow **nie** uruchamia się na pull requestach ani pushach.

## Zmienne środowiskowe

| Zmienna                               | Domyślnie                        | Znaczenie                                                    |
| ------------------------------------- | -------------------------------- | ------------------------------------------------------------ |
| `BASE_URL`                            | `http://127.0.0.1:8080`          | Adres Caddy stosu testowego (bez końcowego `/`).             |
| `VUS`                                 | `50` (`steady`), `150` (`burst`) | Wirtualni użytkownicy.                                       |
| `DURATION`                            | `5m` (`steady`), `2m` (`burst`)  | Czas trwania obciążenia.                                     |
| `PILGRIMAGE_ID`                       | —                                | Zawęża publiczne kolekcje filtrem `pilgrimage`.              |
| `LOAD_USER_TOKEN`                     | —                                | Token uczestnika; dodaje odczyt `chat_rooms`.                |
| `PB_URL`                              | `http://127.0.0.1:8090`          | API PocketBase dla seeda.                                    |
| `PB_ADMIN_EMAIL`, `PB_ADMIN_PASSWORD` | wymagane                         | Konto superusera; **brak** domyślnego hasła.                 |
| `LOAD_PARTICIPANTS`                   | `500`                            | Liczba uczestników.                                          |
| `LOAD_GROUPS`                         | `20`                             | Liczba grup (i pokoi czatu).                                 |
| `LOAD_MESSAGES`                       | `1000`                           | Liczba wiadomości czatu.                                     |
| `LOAD_MAP_POINTS`                     | `100`                            | Liczba punktów mapy.                                         |
| `API_CONTAINER`                       | `api`                            | Kontener PocketBase dla telemetrii.                          |
| `WAL_PATH`                            | `/pb_data/data.db-wal`           | Ścieżka `data.db-wal`; w tym repo `/pb/pb_data/data.db-wal`. |

## Progi SLA

Bramkę pass/fail wyznacza `SLA_THRESHOLDS` w `common.js` (ADR-0111):

| Metryka                                             | Próg                                |
| --------------------------------------------------- | ----------------------------------- |
| `http_req_duration`                                 | `p(95) < 500 ms`, `p(99) < 1000 ms` |
| `http_req_failed`                                   | `rate < 0.01`                       |
| `server_errors_5xx`                                 | `count == 0`                        |
| `database is locked` / `SQLITE_BUSY` w logach `api` | `0` (telemetria)                    |

Wynik bazowy maksymalnej liczby VU na docelowym hoście jest `[PLANOWANE]`
w [#558](https://github.com/pasjonatprogramowania/ordynariat-app/issues/558).
