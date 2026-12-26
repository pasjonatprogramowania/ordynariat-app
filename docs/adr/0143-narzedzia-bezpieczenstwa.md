# ADR-0143: Narzędzia bezpieczeństwa: Semgrep i Trivy w CI, bez Falco i Wazuh na serwerze

- **Status:** Zatwierdzony
- **Data:** 2026-12-26
- **Decydenci:** właściciel repozytorium (zgoda w rozmowie 2026-12-26)
- **Dotyczy:** `.github/workflows/security.yml`, `scripts/ci/semgrep.sh`, `.husky/pre-commit`, ADR-0002, ADR-0009

## Kontekst

Właściciel zapytał, czy projekt używa pięciu narzędzi: Semgrep, Gitleaks, Trivy, Falco i Wazuh.
Stan przed tą decyzją:

- **Gitleaks** działa w CI: na PR sprawdza commity z PR-a, co tydzień całą historię. Blokuje merge. Przed commitem nic nie szukało sekretów, a sekret w publicznym repo jest spalony już po wypchnięciu.
- **Trivy** skanuje obrazy bazowe i obrazy wydania. Nie sprawdzał samych plików Dockerfile ani `Cargo.lock` aplikacji nadawcy na komputer (`cargo deny` obejmuje tylko `apps/broadcaster`).
- **Semgrep** nie był używany. CodeQL analizuje tylko JavaScript i TypeScript, działa poza PR-em i nie blokuje.
- **Falco i Wazuh** nie były używane. To nie są skanery kodu, tylko programy działające stale na serwerze.

Produkcja to jeden serwer z Docker Compose (ADR-0009): 2 vCPU i 2 GB RAM (ADR-0002).
Limity pamięci stale działających usług w `infra/docker/docker-compose.yml` dają razem 1664 MB.
Na system i samego Dockera zostaje około 380 MB.

## Decyzja

Przyjmujemy Semgrep i skan repozytorium przez Trivy w `security.yml` oraz Gitleaks przed commitem. Falco i Wazuh nie instalujemy na obecnym serwerze.

### Semgrep

- Job `semgrep` uruchamia `scripts/ci/semgrep.sh`; to samo polecenie działa lokalnie.
- Obraz jest przypięty do skrótu SHA256, a reguły do commita repozytorium `semgrep/semgrep-rules`. Reguły są pobierane przy skanie, nie kopiujemy ich do repo (licencja Semgrep Rules License).
- Bez tokenu i telemetrii (`--metrics=off`); kontener ze skanem nie ma dostępu do sieci.
- Zakres: JavaScript, TypeScript, Rust, Bash, Dockerfile, Compose i GitHub Actions. Blokują znaleziska `ERROR` i `WARNING`. Testy, dokumentacja i `legacy/` są pominięte.
- Lista pominiętych reguł jest w skrypcie. Pojedynczy fałszywy alarm oznacza się w kodzie przez `nosemgrep: <reguła>` z powodem.

Semgrep nie zastępuje CodeQL. CodeQL śledzi przepływ danych między plikami i czyta skrypty w plikach `.vue`, ale obejmuje tylko JS/TS. Semgrep szuka wzorców, obejmuje też Rust, Dockerfile, Compose i workflow, i daje wynik na PR w około minutę. Nie czyta skryptów w `.vue`. Zostają oba.

### Trivy

Job `repo-config` sprawdza Dockerfile (blokuje `HIGH` i `CRITICAL`) oraz zależności z obu plików `Cargo.lock` (blokuje `CRITICAL`, zgodnie z `docs/architecture/podatnosci.md`). `src-cordova/package-lock.json` jest poza tym skanem: ma tylko zależności deweloperskie, a te Trivy domyślnie pomija; zmiany Cordovy idą osobną gałęzią (AGENTS.md § 4.3). Główny `package-lock.json` zostaje przy `npm audit`. Trivy nie sprawdza plików Compose; robi to Semgrep i `tests/unit/security/infra-hardening.test.mjs`.

### Gitleaks

Hook `pre-commit` sprawdza pliki dodane do commita, jeśli program `gitleaks` jest zainstalowany. Jeśli go nie ma, hook wypisuje informację i nie blokuje; CI sprawdza zawsze.

### Falco i Wazuh

| | Falco | Wazuh |
| --- | --- | --- |
| Potrzebuje | domyślnie 512 MB, limit 1 GB RAM | serwer centralny: 4 vCPU, 8 GB RAM, 120 GB dysku (do 25 agentów) |
| Nasz serwer | wolne około 380 MB | 2 vCPU, 2 GB RAM |
| Uprawnienia | `SYS_ADMIN`, `SYS_PTRACE` i gniazdo Dockera, czyli w praktyce root na hoście | agent na hoście i stałe połączenie z serwerem centralnym |
| Wniosek | nie na obecnym serwerze | nie dla jednego serwera |

Oba narzędzia tylko zgłaszają alerty. Bez osoby, która je czyta, zabierają pamięć aplikacji i nic nie chronią.
Nie dodajemy też wyłączonej konfiguracji, bo na tym serwerze nie wolno byłoby jej włączyć.

Do Falco wracamy, gdy serwer ma co najmniej 4 GB RAM i jest wyznaczony odbiorca alertów. Do Wazuh wracamy, gdy jest kilka serwerów, osobna maszyna na część centralną i opis przetwarzania logów w `rodo.md`. Każdy powrót wymaga nowego ADR-a.

## Konsekwencje

### Pozytywne

- Błąd w Dockerfile, workflow lub kodzie Rust jest widoczny na PR, a nie dopiero po wdrożeniu.
- Nowa reguła u dostawcy nie zaczerwieni PR-a, który jej nie dotyczy.
- Serwer nie traci pamięci i nie dostaje nowego procesu z prawami roota.

### Negatywne / koszty

- Dependabot nie podnosi obrazu ani reguł Semgrep w skrypcie. Trzeba robić to ręcznie, razem z kwartalnym przeglądem bezpieczeństwa.
- Dwa nowe joby na każdym PR, razem około 2–3 minut pracy maszyn GitHuba.
- Włamanie na działający serwer nadal wykryją tylko obecne alerty (`docs/architecture/operacje.md` § 5).

### Neutralne

- Nowe joby blokują merge dopiero wtedy, gdy właściciel doda je do wymaganych sprawdzeń gałęzi `master`.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Gotowe zestawy reguł z semgrep.dev | Zmieniają się bez naszego udziału, więc mogą nagle zablokować wszystkie PR-y. |
| Semgrep zamiast CodeQL | Nie czyta skryptów w `.vue` i słabiej śledzi przepływ danych. |
| Tylko CodeQL | Nie obejmuje w naszej konfiguracji Rust, Dockerfile ani Compose. |
| Falco z obniżonym limitem pamięci | Limit poniżej wartości domyślnej grozi zabiciem procesu, a więc ciszą zamiast alertów. |
| Sam agent Wazuh | Wymaga serwera centralnego, którego nie mamy. |

## Powiązane

- Dokumentacja: `docs/architecture/podatnosci.md` § 3, `docs/architecture/operacje.md` § 5
- Wymagania Wazuh: <https://documentation.wazuh.com/current/quickstart.html>
- Falco w kontenerze: <https://falco.org/docs/setup/container/>; domyślne zasoby: <https://github.com/falcosecurity/charts/blob/master/charts/falco/values.yaml>
