# ADR-0111: Testy obciążeniowe k6 i bramki SLA

- **Status:** Proponowany
- **Data:** 2026-12-20
- **Decydenci:** Właściciel repozytorium
- **Dotyczy:** `tests/load/`, `.github/workflows/load-test.yml`, `docs/architecture/testy.md`, `docs/architecture/wydajnosc.md`, issue `#558`

## Kontekst

System Ordynariat App działa na pojedynczym hoście za Caddy z PocketBase i SQLite w trybie WAL. Dotychczasowe testy (jednostkowe, integracyjne i Playwright E2E) nie weryfikują zachowania stosu pod jednoczesnym obciążeniem wielu pielgrzymów ani po gwałtownym skoku ruchu wywołanym powiadomieniem push. Największe ryzyka to:

- blokady zapisu SQLite (`database is locked` / `SQLITE_BUSY`) i wzrost pliku `data.db-wal`,
- degradacja latencji publicznych i uwierzytelnionych odczytów powyżej progu użyteczności na telefonie,
- wyczerpanie limitu otwartych deskryptorów plików (FD) lub pamięci kontenerów `caddy` / `api`.

## Decyzja

Przyjmujemy **Grafana k6** jako samodzielną binarkę / obraz kontenera (`grafana/k6:0.54.0`) poza `package.json` (zgodnie z `AGENTS.md` § 7 — zero nowych zależności w bundle aplikacji i w `npm` workspaces).

1. **Dwa scenariusze obciążeniowe w `tests/load/`:**
   - `steady.js` — 5-minutowy ruch mieszany pielgrzymów (plan, pieśni, modlitwy, punkty mapy, aktualności, opcjonalnie pokoje czatu dla tokenu testowego),
   - `burst.js` — gwałtowny skok liczby wirtualnych użytkowników po powiadomieniu push (`news`, `plan_days`, `events`).
2. **Progi SLA (bramka pass/fail):**
   - `http_req_duration`: `p(95) < 500 ms` oraz `p(99) < 1000 ms`,
   - `http_req_failed`: `< 1%`,
   - zero odpowiedzi `5xx` (`server_errors_5xx == 0`),
   - zero wpisów `database is locked` / `SQLITE_BUSY` w logach kontenera `api`.
3. **Telemetria i seed:**
   - idempotentny generator `tests/load/seed-load.mjs` tworzy wyłącznie fikcyjne rekordy (`example.com`), czyta dane administratora ze zmiennych środowiskowych (brak twardo wpisanych sekretów),
   - `tests/load/collect-telemetry.sh` zbiera `docker stats --no-stream`, rozmiar `data.db-wal`, liczbę otwartych FD procesu PocketBase oraz licznik blokad SQLite w logach `api` (bez PII).
4. **Miejsce uruchamiania i CI:**
   - testy uruchamia się lokalnie lub ręcznie przez `.github/workflows/load-test.yml` (`workflow_dispatch`).
   - workflow NIE uruchamia się automatycznie na Pull Requestach ani pushach (koszt czasu CI oraz niestabilna wydajność współdzielonych runnerów GitHub Actions).
5. **Izolacja sieciowa i RODO:**
   - testy działają wyłącznie na lokalnym/testowym stosie (`docker-compose.e2e.yml`) z atrapą SMTP (Mailpit) i wyłączonym push — zero połączeń do usług zewnętrznych i zero rzeczywistych danych osobowych.

## Konsekwencje

### Pozytywne

- Zero narzutu na `node_modules`, bundle aplikacji i czas standardowego CI na PR-ach.
- Powtarzalne progi SLA i skrypt telemetrii pozwalają mierzyć wpływ indeksów SQLite (`#559`) oraz przyszłych optymalizacji Caddy / PocketBase.

### Negatywne / koszty

- Ręczne uruchamianie testów nie wykrywa automatycznie regresji wydajności w pojedynczym PR.
- Wynik bazowy maksymalnej liczby VU na docelowym hoście musi zostać zmierzony osobno poza standardowym CI (`[PLANOWANE]`, issue `#558`).

### Neutralne

- Obraz `grafana/k6` jest pobierany dopiero w momencie uruchamiania testu obciążeniowego (nie należy do obrazu produkcyjnego).

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| `autocannon` / `artillery` jako paczka `npm` | Dodaje zależności do repo i słabiej wspiera progi percentylowe (`thresholds`) oraz scenariusze `ramping-vus` niż k6. |
| Uruchamianie testów obciążeniowych na każdym PR | Wydłuża CI i daje niestabilne wyniki na współdzielonych runnerach. |
| Testowanie przeciwko środowisku produkcyjnemu | Ryzyko zakłócenia działania usługi i naruszenie izolacji danych (RODO). |

## Powiązane

- Issues: `#558`, `#559`
- Dokumentacja: `tests/load/README.md`, `docs/architecture/testy.md`, `docs/architecture/wydajnosc.md`
