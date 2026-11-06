# PR-12 — Restore nie trafia do nazwanego wolumenu

- **Severity:** BLOCKER
- **Priorytet:** P0
- **Warstwa:** infra
- **Wymaga ADR:** tak — [ADR-0036](../../../adr/0036-gotowosc-produkcyjna.md)
- **Etykiety:** `infra`, `backup`, `P0`

## Problem

Produkcja/staging używają nazwanych wolumenów `pb_data`/`pb_data_staging`, a
runbook każe odtwarzać backup do `/srv/.../pb_data` lub `./pb_data`. Po
restarcie compose nadal używa wolumenu ze starą/niespójną bazą — restore
„przechodzi”, a aplikacja wstaje na złych danych. `restore.sh` ustawia tylko
`chmod 700`, bez `chown 1000:1000`; katalog zapisany przez roota nie wstanie
jako `pocketbase`. Runbook nie zatrzymuje API przed podmianą.

## Dowody

| Miejsce | Co pokazuje |
| --- | --- |
| `infra/docker/docker-compose.yml:68,176-179` | `pb_data:/pb/pb_data`, nazwany wolumen |
| `infra/docker/docker-compose.staging.yml:18-19` | `pb_data_staging` |
| `docs/architecture/operacje.md:288-324` | restore do katalogu |
| `infra/scripts/restore.sh:98` | tylko `chmod` |

**Pewność:** potwierdzone (konfiguracja vs dokumentacja).

## Zakres

- [x] Zaktualizować runbook: `docker compose stop api`, restore przez
      `docker run --rm -v pb_data:/data ...` albo `docker cp` do wolumenu.
- [x] `restore.sh` ma obsługiwać wolumen (albo dokumentować, że działa tylko
      na katalogu) i ustawiać `chown 1000:1000`.
- [x] Dodać weryfikację po restore: API healthy, liczba rekordów, smoke.
- [x] Test odtworzenia na czystym wolumenie w CI/drill.
      — **`tests/integration/restore-volume.test.mjs` (wymaga Dockera).**
- [x] Nie używać `down -v` w procedurze.

## Kryteria akceptacji

- [x] Restore z backupu na wolumen działa i API wstaje.
- [x] Właściciel plików to `pocketbase`.
- [x] Runbook i skrypt są spójne.
- [x] Test drill przechodzi.
