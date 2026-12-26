# Podatności zależności i obrazów — progi, wyjątki i reakcja

- **Zakres:** `R-12` — skanowanie zależności npm, obrazów Docker, kodu i sekretów; progi naprawy, rejestr wyjątków, licencje i Dependabot.
- **Źródła decyzji:** [ADR-0009](../adr/0009-cicd-github-actions.md) pkt 7, [ADR-0011](../adr/0011-pocketbase-0-40-ustalenia.md) „Negatywne”, `AGENTS.md` § 7, recon § 3.3.
- **Workflow:** `.github/workflows/security.yml` (cotygodniowo, przy PR i po scaleniu do `master`). Bramka jakości: `.github/workflows/ci.yml`.
- **Jedno źródło prawdy dla progów:** ten dokument. Workflow odwołuje się do niego komentarzem i nie definiuje własnych terminów.

---

## 1. Progi i terminy naprawy

Termin liczy się **od daty alertu** (pierwsze zgłoszenie w workflow, Dependabot, CodeQL lub issue), nie od daty, w której ktoś zauważył wpis.

| Waga | Kryterium | Termin naprawy | Czy wyjątek jest dopuszczalny |
| --- | --- | --- | --- |
| Krytyczna | CVSS ≥ 9,0 **lub** severity `critical` | **7 dni** | **Nie.** Naprawiamy, usuwamy funkcję albo wyłączamy komponent. Jeśli nie ma poprawki — decyzja człowieka o wyłączeniu funkcji i wpis w rejestrze incydentów; nie tworzymy wpisu w rejestrze wyjątków. |
| Wysoka | CVSS 7,0–8,9 **lub** severity `high` | **30 dni** | Tak, maks. na 30 dni, z issue i datą wygaśnięcia. |
| Średnia | CVSS 4,0–6,9 **lub** severity `medium` | **90 dni** | Tak, maks. na 90 dni, z issue i datą wygaśnięcia. |
| Niska | CVSS < 4,0 **lub** severity `low` | przy najbliższej aktualizacji | Tak; wpis w rejestrze nie jest wymagany, ale zalecany przy grupowaniu. |

**Zależności deweloperskie (`devDependencies`)** mają te same terminy. „Dev-only” nie jest wiecznym wyjątkiem — narzędzie budujące (`vite`, `esbuild`) trafia do artefaktu, a skrypt CI ma dostęp do sekretów. Wyjątek dotyczy wyłącznie podatności w narzędziu, którego **nie uruchamiamy w CI ani w produkcji**; wymaga dowodu (brak wywołania w `.github/workflows/` i w skryptach `package.json`) i wpisu w rejestrze.

**Zasada praktyczna:** jeżeli poprawka jest dostępna i nie łamie kompatybilności, wdrażamy ją od razu, niezależnie od terminu. Termin jest maksimum, nie celem.

---

## 2. Rejestr wyjątków

**Brak wyjątków.** Poniższa tabela jest szablonem; każdy przyszły wpis musi mieć issue, termin i osobę odpowiedzialną.

| Pakiet / obraz | Podatność / CVE | Uzasadnienie | Issue | Data wygaśnięcia | Osoba |
| --- | --- | --- | --- | --- | --- |

Zasady rejestru (`check-audit-exceptions.mjs`, `R-12`):

1. Brak numeru issue → błąd (kod `1`).
2. Brak daty wygaśnięcia → błąd.
3. Data wygaśnięcia minęła → błąd; wyjątek przestaje obowiązywać automatycznie.
4. Wpis dotyczy podatności **krytycznej** → błąd. Krytycznych nie wyjątkujemy.
5. Wpis bez uzasadnienia i osoby → błąd przeglądu (skrypt może tego nie wykryć, człowiek musi).
6. Wyjątek nie może być dłuższy niż termin dla wagi z § 1; po wygaśnięciu skan znów blokuje.

Rejestr jest częścią tego dokumentu, a nie komentarzem w workflow. Wpis w issue bez wpisu tutaj nie istnieje.

---

## 3. Co jest skanowane

Wszystkie joby z `security.yml` uruchamiają się na PR, po scaleniu do `master` i w poniedziałek o 04:00 UTC.

| Obszar | Narzędzie | Kiedy | Co blokuje | Wynik |
| --- | --- | --- | --- | --- |
| Zależności npm (produkcyjne) | `npm audit --omit=dev --audit-level=high --json` | PR + poniedziałek 04:00 UTC | podatność `high` lub `critical` | `audit-report.json` jako artefakt CI |
| Obrazy Docker (baza) | `trivy image` | PR + poniedziałek | `critical` (skanowanie `high` jest raportowane, ale nie blokuje) | `trivy-*.json` jako artefakt CI |
| Dockerfile, `Cargo.lock` | `trivy fs --scanners vuln,misconfig` | PR + poniedziałek | podatność `critical` albo błędna konfiguracja `high`/`critical` | `trivy-repo.json` jako artefakt CI |
| Kod JS/TS/Rust, Bash, Dockerfile, Compose, workflow | Semgrep (`scripts/ci/semgrep.sh`, [ADR-0143](../adr/0143-narzedzia-bezpieczenstwa.md)) | PR + poniedziałek | znalezisko `ERROR` lub `WARNING` | log joba |
| Kod JS/TS | CodeQL (`javascript-typescript`) | PR + poniedziałek | nie blokuje merge; check czerwienieje przy nowym alercie o wadze `error`, `high` lub `critical` | check „CodeQL” z adnotacjami w PR, alert w Security tab |
| Sekrety | `gitleaks` | przed commitem (jeśli zainstalowany), PR + poniedziałek | wykrycie wzorca sekretu w historii/PR | raport akcji |
| Licencje | `npx license-checker@25.0.1` | PR + poniedziałek | licencja spoza allowlisty | log akcji |
| Podatności zależności | Dependabot (npm, Docker, Actions) | tygodniowo | nie blokuje; otwiera PR | PR + alert |
| Binarka PocketBase | przegląd wydań (`D-18`) | cyklicznie, ręcznie | decyzja człowieka o aktualizacji | wpis w `operacje.md`/issue |

**Dlaczego `high` w npm blokuje, a w obrazie tylko `critical`:** zależność npm trafia do bundla i wykonuje się w przeglądarce użytkownika — łatwa do wykorzystania i do poprawienia przez `npm update`. Obraz bazowy ma zwykle więcej znanych podatności bez poprawki (`ignore-unfixed: true`), a aktualizacja bazy wymaga przebudowy i testów; blokowanie każdego `high` zatrzymałoby PR-y na 30 dni niezależnie od ryzyka. `critical` blokuje zawsze.

**Least privilege:** workflow ma tylko `contents: read` i `security-events: write`; nie nadajemy `pull-requests: write`, więc skan nie komentuje PR-a automatycznie. Wynik jest w artefakcie (JSON) i w logu przebiegu; reviewer odczytuje go przed merge. Automatyczny komentarz to świadomie odrzucona wygoda — wymagałby szerszego tokenu.

**Uwaga o `npm audit --omit=dev --audit-level=high`:** bramka PR obejmuje wyłącznie zależności produkcyjne (to one trafiają do artefaktu). Podatności w `devDependencies` są raportowane osobno i mają terminy z § 1, ale nie blokują merge, zgodnie z R-12. Kontrakt `package.json` (`security:audit`) używa tego samego polecenia.

---

## 4. Obrazy i tagi

Zasada: **żaden obraz nie używa `latest`**; tag jest przypięty i jawny (`ADR-0009` pkt 5). Skanujemy **ten konkretny tag**, nie `latest`.

| Obraz | Źródło w repo | Tag | Skan |
| --- | --- | --- | --- |
| `alpine:3.24` | `apps/api/Dockerfile` (etap `download` i finalny) | przypięty minor | `trivy image alpine:3.24` |
| `ordynariat-api:local` | build z `apps/api/Dockerfile` (compose) | tag lokalny | `[PLANOWANE]` pełny skan obrazu po dodaniu builda do CI (`D-02`/`D-06`); dziś poza `security.yml` |
| obrazy web/admin/nginx | `[PLANOWANE]` `D-02`/`D-03` (ADR-0009 pkt 5) | do przypięcia | do dopisania do macierzy, gdy powstaną Dockerfile'e |
| Caddy | `[PLANOWANE]` `D-04` (`infra/caddy/Caddyfile`) | do przypięcia | do dopisania do macierzy |

Macierz w `security.yml` zawiera dziś **wyłącznie** `alpine:3.24`, bo tylko ten obraz bazowy istnieje w repozytorium (`apps/api/Dockerfile`). Rozszerzamy ją w tym samym PR-ze, w którym powstaje nowy Dockerfile — nie „na zapas”.

**Czego trivy nie widzi:** binarki PocketBase pobieranej w `apps/api/Dockerfile` nie obejmuje Dependabot ani skan npm. Trivy na zbudowanym obrazie może wykryć część znanych modułów Go, ale nie jest to pełny przegląd wydań. Dlatego:

- wersja `PB_VERSION` i suma `PB_SHA256` są przypięte (`ADR-0011` pkt 1–2);
- wydania PocketBase przeglądamy cyklicznie w `D-18` (w epiku E8 `R-12` odwołuje się błędnie do `D-16`, które dotyczy szyfrowania backupów — obowiązuje `D-18`);
- aktualizacja binarki to osobne zadanie z testem przepływu OTP (`T-08`), nie „przy okazji” zmiany compose.

---

## 5. Licencje

Allowlista (`R-12` krok 5): **MIT, Apache-2.0, BSD (2- i 3-klauzulowa), ISC, OFL (1.1)**. Skanujemy zależności **produkcyjne** (to, co trafia do dystrybuowanego artefaktu); licencje narzędzi deweloperskich są sprawdzane w PR, ale nie blokują merge — inaczej allowlista musiałaby obejmować cały łańcuch narzędzi, którego nie dystrybuujemy.

| Licencja | Status | Uwagi |
| --- | --- | --- |
| MIT | dozwolona | najczęstsza w ekosystemie JS |
| Apache-2.0 | dozwolona | wymaga zachowania NOTICE, jeśli plik istnieje |
| BSD-2-Clause / BSD-3-Clause | dozwolona | wymaga zachowania copyright |
| ISC | dozwolona | równoważna uproszczonemu MIT |
| OFL-1.1 | dozwolona | fonty (`@fontsource/poppins`); nie wolno sprzedawać samego fontu |
| GPL / AGPL / LGPL | **zabroniona** | copyleft w kodzie dystrybuowanym; wyjątek wymaga ADR i decyzji człowieka |
| MPL-2.0, EPL i inne licencje spoza allowlisty (w tym nie-OSI) | **wymaga decyzji** | dodanie do allowlisty wymaga wpisu tutaj i akceptacji człowieka; wyjątek: build-only `lightningcss` — patrz niżej |
| Brak licencji / `UNLICENSED` | **zabroniona** | nie wiemy, na co pozwala autor; nie dodajemy |

Skan: `npx --yes license-checker@25.0.1 --production --excludePrivatePackages --excludePackages "lightningcss@1.33.0;lightningcss-win32-x64-msvc@1.33.0" --onlyAllow "MIT;Apache-2.0;BSD;BSD-2-Clause;BSD-3-Clause;ISC;OFL;OFL-1.1"`. Wersja narzędzia jest przypięta w workflow; aktualizacja to zmiana w `.github/workflows/security.yml`, nie „latest” w `npx`.

**Wykluczenie techniczne (nie zmienia allowlisty):** `lightningcss` i `lightningcss-win32-x64-msvc` są licencjonowane MPL-2.0, ale to natywne narzędzie **buildowe** Vite/Quasar — nie trafia do bundla ani do dystrybuowanego artefaktu. Wersje w `--excludePackages` są jawne celowo: po aktualizacji wpis przestaje pasować, CI czerwienieje i wymusza ponowny przegląd. To nie jest zgoda na MPL w kodzie dystrybuowanym.

Przykład z recon § 3.3 (licencja nie-OSI w prototypie) jest powodem, dla którego allowlista jest zamknięta: „działa” nie znaczy „wolno dystrybuować”.

---

## 6. Dependabot

Konfiguracja: [`.github/dependabot.yml`](../../.github/dependabot.yml).

| Ekosystem | Katalog | Harmonogram | Grupowanie |
| --- | --- | --- | --- |
| npm | `/` | tygodniowo (poniedziałek) | `npm-minor-patch` (minor i patch, bez `pocketbase`), `npm-eslint`, `npm-commitlint`, `npm-vitest`, `npm-workbox`, `npm-build` (majors); pozostałe majors jako osobne PR |
| Docker | `/apps/api` | tygodniowo | grupa `docker-api` (obraz bazowy z Dockerfile) |
| Docker | `/infra/docker` | tygodniowo | grupa `docker-compose` (obrazy z compose) |
| GitHub Actions | `/` | tygodniowo | grupa `github-actions` |

PR-y Dependabota przechodzą te same testy co każda inna zmiana (`npm run lint`, `npm run typecheck`, `npm test`, `npm run build`) i bramkę z § 9 `AGENTS.md`; zielony przebieg to warunek merge, nie dowód zgodności wersji. Dlatego major idą osobno: jeden pakiet z niezgodnym peer range (np. `eslint` 10 przy `eslint-plugin-vue` 9, `sass-embedded` 2 przy `vite` 8, który deklaruje peerOptional `^1.70.0`) czerwieni `npm ci` w całej grupie i blokuje pozostałe poprawki. Grupy dobierają pakiety, które muszą aktualizować się razem (`eslint` z `@eslint/*`, `@commitlint/cli` z `@commitlint/lint`, `vitest` z `@vitest/*`, `workbox-*`), a `npm-minor-patch` zbiera tylko minor i patch. Pakiet z oczekującym majorem nie dostaje mniejszych aktualizacji we wspólnej grupie, dopóki ten major nie zostanie zmergowany albo zignorowany.

`typescript` jest ignorowany od `>=6.1.0`, bo `typescript-eslint` deklaruje peer range `>=4.8.4 <6.1.0`. Limit podnosi się w `.github/dependabot.yml` (`ignore` → `dependency-name: typescript`) po aktualizacji `typescript-eslint`; test `tests/unit/ci/dependabot.test.mjs` czyta peer range z `package-lock.json` i czerwienieje tylko wtedy, gdy limit jest za wysoki (za niski limit to ostrzeżenie w diagnostyce testu).

Właściciel przeglądu PR-ów Dependabota: **utrzymujący repozytorium** (właściciel produktu wyznacza osobę; brak wyznaczenia = PR nie jest mergowany). Wpis w komentarzu pliku `.github/dependabot.yml`.

**Dependabot NIE obejmuje binarki PocketBase.** PocketBase jest pobierany w `apps/api/Dockerfile` jako archiwum z wydania GitHub o przypiętej wersji i sumie SHA256 — nie jest zależnością npm, obrazem bazowym ani akcją. Dependabot nie otworzy PR-a na nową wersję PocketBase i nie zgłosi jej podatności. To najczęstsze złudzenie bezpieczeństwa w tym projekcie; jedyną siatką jest `D-18` (cykliczny przegląd wydań) i ręczna aktualizacja z testem OTP.

---

## 7. Procedura reakcji

1. **Źródło alertu:** cotygodniowy `security.yml`, PR, Dependabot, CodeQL, gitleaks, zgłoszenie człowieka. Każdy alert trafia do issue z etykietą `bezpieczenstwo` (jeśli etykieta nie istnieje — utwórz ją; to nie jest operacja na GitHubie wykonywana przez agenta bez zgody).
2. **Triage w ciągu 1 dnia roboczego:** potwierdź, że podatność dotyczy naszej wersji i jest osiągalna (nie tylko „jest w drzewie zależności”). Ustal wagę wg § 1 i termin.
3. **Krytyczna:** naprawa lub wyłączenie funkcji w **7 dni**. Jeżeli dotyczy uwierzytelniania, dostępu do danych uczestników lub sekretów — uruchom procedurę incydentu `R-13` i oceń obowiązek zgłoszenia w 72 h ([`incydenty.md`](incydenty.md), `R-13`).
4. **Wysoka/średnia:** naprawa w terminie z § 1. Jeżeli poprawki nie ma — wyjątek w rejestrze § 2 z issue i datą.
5. **Niska:** grupuj przy najbliższej aktualizacji; nie otwieraj osobnego PR-a dla jednej kosmetycznej zmiany.
6. **Naprawa:** PR z aktualizacją, testy (`npm run lint`, `npm run typecheck`, `npm test`, `npm run build`), ponowny skan; zamknij issue z linkiem do przebiegu.
7. **Wyjątek:** wpis w rejestrze + issue + data wygaśnięcia + osoba; `node scripts/check-audit-exceptions.mjs` musi przejść. Brak któregokolwiek elementu = wyjątek nie istnieje.
8. **Po incydencie:** aktualizacja tego dokumentu lub `incydenty.md`, jeśli procedura się nie sprawdziła. Nie „dopisujemy na końcu”, tylko poprawiamy krok, który zawiódł.

**Czego nie robimy:** nie wyłączamy skanu „na chwilę”, nie dodajemy `ignore` bez issue. Bramka merge obejmuje zależności produkcyjne; podatność `high`/`critical` w `devDependencies` musi mieć wpis w rejestrze wyjątków z terminem naprawy, ale nie blokuje PR-a. Cichy wyjątek jest gorszy niż brak skanu, bo tworzy fałszywe poczucie bezpieczeństwa.

---

## 8. Powiązane

- [`bezpieczenstwo.md`](bezpieczenstwo.md) — nagłówki i XSS
- [`reguly-dostepu.md`](reguly-dostepu.md) — reguły i macierz penetracyjna
- [`przeglad-regul.md`](przeglad-regul.md) — checklista przed wydaniem
- [`operacje.md`](operacje.md) § 5 — monitoring i alerty (wpis „nowa podatność krytyczna” jest `[PLANOWANE]` w `R-12`; nie zmieniamy tego pliku w tej warstwie)
- [`incydenty.md`](incydenty.md) — procedura reagowania na incydenty (`R-13`)
- [ADR-0009](../adr/0009-cicd-github-actions.md) pkt 7 — Dependabot i CodeQL
- [ADR-0011](../adr/0011-pocketbase-0-40-ustalenia.md) — aktualizacje PocketBase zależą od nas
- Zadania: `R-12`, `R-13`, `D-16`, `D-17`, `D-18`
