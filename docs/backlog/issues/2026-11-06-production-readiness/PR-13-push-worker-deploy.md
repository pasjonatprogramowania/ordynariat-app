# PR-13 — push-worker niepublikowany; build na produkcji

- **Severity:** BLOCKER
- **Priorytet:** P0
- **Warstwa:** infra, ci
- **Wymaga ADR:** tak — [ADR-0036](../../../adr/0036-gotowosc-produkcyjna.md)
- **Etykiety:** `infra`, `ci`, `P0`

## Problem

`release.yml` publikuje tylko `api`, `web`, `admin`. `push-worker` ma w
compose `build:` + lokalny tag `ordynariat-push-worker:local`. Na czystym
serwerze `docker compose pull` próbuje pobrać lokalny tag (błąd) albo
`up -d` buduje workera na produkcji — sprzecznie z ADR-0009 i modelem
„serwer nie buduje”.

## Dowody

| Miejsce | Co pokazuje |
| --- | --- |
| `.github/workflows/release.yml:22-31` | macierz bez push-worker |
| `infra/docker/docker-compose.yml:154-170` | `build:` + lokalny tag |
| `infra/docker/docker-compose.drill.yml:22-25` | worker wyłączony profilem |
| `docs/adr/0009-cicd-github-actions.md:105-106` | serwer tylko pull |

**Pewność:** potwierdzone co do braku publikacji; `compose pull` wymaga testu.

## Zakres

- [x] Dodać `push-worker` do macierzy release (obraz + tagi).
- [x] W compose produkcyjnym używać `image:` bez `build:` (albo profilu
      build tylko dla dev).
- [x] Dodać obraz do `wait_for_images`/deploy.
- [x] `Dockerfile`: `npm ci`, pin base image digest.
- [ ] Test deployu z czystego hosta (pull, bez źródeł). — **do wykonania na
      środowisku staging; drill pokrywa pull z lokalnego rejestru.**
- [x] Zaktualizować `images.md`/ADR-0009. — **`images.md`; ADR-0009 jest
      zatwierdzony i zgodnie z AGENTS.md § 10.1 nie jest edytowany.**

## Kryteria akceptacji

- [x] Deploy z czystego serwera pobiera wszystkie obrazy. — **kod i drill;
      pełny test na czystym hoście do potwierdzenia operacyjnie.**
- [x] Produkcja nie buduje ze źródeł.
- [ ] Worker startuje i wysyła testowe powiadomienie. — **wymaga kluczy VAPID
      i konta `push_worker` na środowisku.**
