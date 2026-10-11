# ADR-0009: CI/CD na GitHub Actions i wdrożenie przez Docker Compose

- **Status:** Zatwierdzony
- **Data:** 2026-10-11
- **Decydenci:** Zespół projektu (decyzja właściciela produktu: pasjonatprogramowania)
- **Dotyczy:** `.github/workflows`, `infra/docker`, `infra/caddy`, `infra/scripts`


> **Korekta:** ustalenia dotyczące wersji PocketBase, procedury backupu i limitów OTP
> zostały zweryfikowane na kodzie wersji 0.40.5 i doprecyzowane w [ADR-0011](0011-pocketbase-0-40-ustalenia.md).
> Ten dokument pozostaje w mocy w zakresie, w jakim ADR-0011 go nie koryguje.

## Kontekst

Repozytorium jest na GitHubie (`pasjonatprogramowania/ordynariat-app`). Wymagania:

- „cała aplikacja ma się włączać docelowo na dockerze",
- jedna osoba utrzymuje projekt, więc proces wdrożenia musi być **jednokomendowy**
  i odporny na pomyłki,
- system przetwarza dane osobowe, więc wdrożenie musi być powtarzalne, wersjonowane
  i odwracalne,
- junior i agenci AI mają pracować na Pull Requestach z automatyczną bramką jakości —
  bez tego „działa u mnie" staje się normą.

Punkty końcowe: aplikacja pielgrzyma, panel administracyjny, API, baza (wolumen),
reverse proxy z HTTPS.

## Decyzja

**Przyjmujemy GitHub Actions jako CI oraz Docker Compose jako jedyny mechanizm
uruchomienia i wdrożenia (lokalnie i na produkcji).** Ten sam plik compose obsługuje
oba środowiska; różnią się wyłącznie zmienne środowiskowe i plik nadpisań.

Konkretnie:

1. **Workflow CI** (`.github/workflows/ci.yml`), uruchamiany na `pull_request` i `push` do `master`:
   - `lint` — ESLint + Prettier `--check`,
   - `typecheck` — `vue-tsc --noEmit` dla obu aplikacji,
   - `test` — Vitest (jednostkowe + komponentowe), z raportem pokrycia,
   - `test:integration` — PocketBase w `services:`, migracje + testy reguł dostępu i OTP,
   - `build` — build obu frontendów + walidacja, że artefakty istnieją,
   - `e2e` — `docker compose up` i Playwright przeciwko prawdziwemu stackowi,
   - `lighthouse` — budżety wydajności i dostępności ([ADR-0005](0005-pwa-offline-first.md)),
   - `docker` — build obrazów (bez pushu na PR-ach).
   Wszystkie joby muszą przejść, żeby PR mógł zostać zmergowany (wymóg w ustawieniach repo,
   nie tylko w pliku).
2. **Ochrona gałęzi `master`:** brak bezpośredniego pushu, wymagany PR, wymagane
   przejście CI, wymagane zatwierdzenie. **Wyjątek: pierwszy commit inicjalizujący
   repozytorium**, wykonany bezpośrednio przez właściciela.
3. **Wdrożenie** (`.github/workflows/deploy.yml`), uruchamiane ręcznie (`workflow_dispatch`)
   lub po tagu `v*`:
   - budowa obrazów i wypchnięcie do **GitHub Container Registry** (`ghcr.io`) z tagami
     `latest` + `sha-<krótki>` + wersją,
   - wdrożenie przez SSH na serwer: `docker compose pull && docker compose up -d`,
   - **przed wdrożeniem: backup bazy** (`pocketbase backup`) — skrypt `infra/scripts/backup.sh`,
   - **po wdrożeniu: smoke test** (`infra/scripts/smoke.sh`) — sprawdza `/healthz`,
     logowanie, pobranie listy pieśni; niepowodzenie = **automatyczny rollback**
     do poprzedniego tagu obrazu,
   - powiadomienie o wyniku.
4. **Sekrety:** wyłącznie przez GitHub Secrets / zmienne środowiskowe serwera.
   **Zakaz umieszczania sekretów w repo, w obrazie i w logach.** `.env` jest w `.gitignore`,
   a workflow ma krok skanujący, który failuje przy wykryciu wzorca sekretu w commicie.
5. **Obrazy:** wieloetapowe, oparte o `node:22-alpine` (build) i `nginx:alpine`
   dla frontendów (statyczne pliki) oraz obraz PocketBase dla API. Kontenery:
   - działają jako użytkownik nieuprzywilejowany,
   - mają `healthcheck`,
   - mają limity pamięci w compose,
   - mają przypięte wersje obrazów bazowych (**nigdy `latest`**).
6. **Compose** (`infra/docker/docker-compose.yml`):
   `caddy` (80/443 + TLS), `api` (PocketBase + wolumen `pb_data`), `web`, `admin`,
   sieć wewnętrzna, nazwane wolumeny, polityki restartu `unless-stopped`.
   Plik `docker-compose.override.yml` na dev wystawia porty i montuje kod.
7. **Zależności:** Dependabot (npm, Docker, GitHub Actions) z tygodniowym harmonogramem
   i grupowaniem aktualizacji; CodeQL dla JS/TS.
8. **Migracje schemy:** uruchamiane automatycznie przy starcie kontenera API
   (`migrate up` w entrypoincie) — migracja musi być **idempotentna i kompatybilna
   wstecz** (najpierw dodaj pole, potem je wypełnij, dopiero w kolejnym wydaniu usuwaj stare).
9. **Środowiska:** `local` (dev), `staging` (opcjonalnie, ten sam compose, inne zmienne),
   `production`. Nie budujemy Kubernetes ani chmury — jeden serwer, jeden compose.
10. **Rollback:** przez zmianę tagu obrazu w `.env` i `docker compose up -d`.
    Procedura opisana w `docs/architecture/operacje.md` i **przetestowana** w zadaniu `D-0x`.

## Konsekwencje

### Pozytywne

- „U mnie działa" przestaje być argumentem — CI uruchamia ten sam compose co produkcja.
- Wdrożenie to jedna komenda, a rollback to zmiana jednego tagu.
- Wszystkie artefakty są wersjonowane i powiązane z commitem (`sha-`).
- Backup przed każdym wdrożeniem — najczęstsza przyczyna utraty danych jest wyeliminowana.
- Dependabot/CodeQL chronią przed zapomnianymi podatnościami.

### Negatywne / koszty

- **Wymaga serwera z SSH i skonfigurowanego dostępu** — dodatkowa praca operacyjna
  (klucz `DEPLOY_SSH_KEY` w sekretach, użytkownik wdrożeniowy, firewall).
- Pełny CI na każdym PR-ze trwa ~10–15 min. Mitygacja: cache npm, równoległe joby,
  pełne E2E tylko dla PR-ów do `master`.
- GitHub Actions ma limity minut dla repozytoriów prywatnych (2 000 min/mies. w planie
  darmowym). Przy tym projekcie wystarcza, ale trzeba monitorować.
- Rowki obrazów w `ghcr.io` wymagają uprawnień `packages: write` w tokenie.

### Neutralne

- Wdrożenie jest „pull-based" na serwerze (obraz z rejestru), a nie „push" plików —
  dzięki temu serwer nie potrzebuje dostępu do kodu źródłowego.
- Nie używamy Kubernetes, Helmów ani Terraforma — skala tego nie wymaga.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Wdrożenie ręczne (`git pull` + `docker compose up` na serwerze) | Brak bramki jakości, brak historii wdrożeń, łatwo zapomnieć o migracjach i backupie. |
| Kubernetes | Ogromny narzut operacyjny przy jednym serwerze i jednym zespole. |
| Vercel/Netlify dla frontendu + osobny backend | Rozdziela wdrożenie na dwa systemy, komplikuje CORS i PWA; sprzeczne z wymogiem „całość na dockerze". |
| Watchtower (auto-update obrazów) | Automatyczne wdrożenie bez bramki i bez backupu; zbyt ryzykowne dla danych osobowych. |
| GitLab CI | Repozytorium jest na GitHubie; dodatkowa platforma bez zysku. |
| Docker Swarm | Rozwiązywałby problem redundancji, którego nie mamy (jeden serwer). |

## Powiązane

- [ADR-0002](0002-backend-pocketbase.md) — backup PocketBase
- [ADR-0006](0006-strategia-testow.md) — joby testowe
- [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md) — backup i retencja
- Issues: `D-01`..`D-18`
