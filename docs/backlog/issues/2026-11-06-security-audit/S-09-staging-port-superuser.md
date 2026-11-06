# S-09 — Staging wystawia PB na 8091; worker jako superuser

- **Severity:** HIGH
- **Priorytet:** P1
- **Warstwa:** infra, api
- **Wymaga ADR:** tak — [ADR-0035](../../../adr/0035-audyt-bezpieczenstwa.md)
- **Etykiety:** `security`, `infra`, `P1`

## Problem

1. `docker-compose.staging.yml` publikuje API na `8091:8090` na wszystkich
   interfejsach. Obejście Caddy omija blokady `/_/`, `_superusers`,
   `/api/settings*`, `/api/backups*` i Basic Auth. PocketBase ma
   `trustedProxy` (XFF), a na porcie 8091 klient ustawia XFF sam — limiter per
   IP jest obchodzony.
2. `PB_WORKER_PASSWORD` jest hasłem **superusera** (`_superusers`), mimo że
   `.env.example` opisuje je jako konto techniczne workera. Wyciek = pełna
   kontrola nad bazą.

## Dowody

| Miejsce | Co pokazuje |
| --- | --- |
| `infra/docker/docker-compose.staging.yml:16-17` | `ports: !override ['8091:8090']` |
| `infra/caddy/Caddyfile:78-105` | blokady działają tylko przez Caddy |
| `apps/push-worker/src/index.mjs:185` | logowanie `_superusers` |
| `.env.example:134-136` | opis „konto techniczne” |
| `apps/api/migrations/1751002200_security_hardening.js:32` | trustedProxy |

**Pewność:** potwierdzone (konfiguracja/kod).

## Zakres

- [x] Usunąć publikację 8091; deploy/backup mają działać w sieci compose.
- [x] Jeśli dostęp zdalny jest konieczny: bind `127.0.0.1:8091` + osobny
      limiter/bez trustedProxy. — **nie jest konieczny; port usunięty.**
- [x] Założyć dedykowane konto `worker` z regułami tylko na
      `push_outbox`/`push_subscriptions`; zrotować obecne hasło superusera.
      — **kolekcja `push_worker`, provisioning w entrypoincie API.**
- [x] Nie przekazywać `PB_WORKER_PASSWORD` do innych usług.
- [x] Test: staging nie odpowiada na 8091 z zewnątrz; worker nie ma dostępu do
      `_superusers`.
- [x] Dokumentacja wdrożenia.

## Kryteria akceptacji

- [x] Port 8091 nie jest publiczny.
- [x] Worker działa na koncie technicznym z minimalnymi prawami.
- [x] Panel `/_/` i `/api/backups` niedostępne z zewnątrz.
- [x] Testy/komenda weryfikacyjna w runbooku.

## Ryzyka

- Zmiana konta workera wymaga migracji/seed i testu push.
- `deploy.sh` używa 8091 do backupu — przepisać na `docker compose exec`.
